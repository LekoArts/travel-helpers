import type { Place, PlaceKind, Point } from './places'
import process from 'node:process'
import { z } from 'zod'
import { httpFailure, LookupError, lookups } from '../cache'

/**
 * Kakao Map, for South Korea, where OpenStreetMap is thin: few places, and
 * hours on fewer still. Needs `KAKAO_REST_API_KEY` (free, developers.kakao.com,
 * with Kakao Map switched on for the app). Written from Kakao's documentation
 * as read on 2026-12-04. Past its free requests Kakao refuses, and bills
 * nothing unless paid use was switched on for the app.
 *
 * Nothing Kakao says is stored: every answer is asked for again.
 */
export const SOURCE = 'Kakao Map'

type Provider = 'kakao-keyword' | 'kakao-category' | 'kakao-transit'

/** True when a key is set. Without one nothing here sends a request. */
export const kakaoSetUp = (): boolean => Boolean(process.env.KAKAO_REST_API_KEY)

/**
 * Roughly South Korea, Jeju included. The box takes in a strip of North
 * Korea and Japan's Tsushima, where Kakao has nothing: an empty answer there
 * is why callers go on to their other source.
 */
export function inKorea({ lat, lon }: Point): boolean {
	return lat >= 33 && lat <= 38.7 && lon >= 124.5 && lon <= 131.9
}

/** Kakao's category groups for what a traveler looks for. A kind not listed has none. */
export const KAKAO_CATEGORIES: Partial<Record<PlaceKind, string>> = {
	sights: 'AT4',
	museums: 'CT1',
	culture: 'CT1',
	restaurants: 'FD6',
	cafes: 'CE7',
	lodging: 'AD5',
	stations: 'SW8',
}

const failureSchema = z.object({
	code: z.number().optional(),
	message: z.string().optional(),
	msg: z.string().optional(),
})

/** One request to Kakao, counted and not stored. The key stays out of the count's key and out of messages. */
async function ask<T>(provider: Provider, url: URL, read: (answer: unknown) => T): Promise<T> {
	const key = process.env.KAKAO_REST_API_KEY
	if (!key)
		throw new LookupError('not-configured', provider, 'KAKAO_REST_API_KEY is not set')
	return lookups.cached(provider, url.toString(), 0, async () => {
		const res = await fetch(url, {
			headers: {
				Authorization: `KakaoAK ${key}`,
			},
			signal: AbortSignal.timeout(15_000),
		})
		const answer: unknown = await res.json().catch(() => undefined)
		if (!res.ok) {
			const said = failureSchema.safeParse(answer)
			// Kakao answers 400 with code -10 when the free requests are used up.
			if (said.success && (said.data.code === -10 || /limit has been exceeded/i.test(said.data.message ?? said.data.msg ?? '')))
				throw new LookupError('quota', provider, 'Kakao\'s free requests are used up')
			throw httpFailure(provider, res.status, `Kakao request failed (${res.status})`)
		}
		return read(answer)
	}, {
		store: false,
	})
}

const coordinate = z.string().regex(/^-?\d+(?:\.\d+)?$/)
const placesSchema = z.object({
	meta: z.object({
		is_end: z.boolean(),
	}),
	documents: z.array(z.object({
		id: z.string().min(1),
		place_name: z.string().min(1),
		category_name: z.string().optional(),
		address_name: z.string().optional(),
		road_address_name: z.string().optional(),
		x: coordinate,
		y: coordinate,
		place_url: z.string().optional(),
		distance: z.string().optional(),
	})),
})

/** Kakao's most places on one page. */
const PAGE = 15

/** Turn one page of a Kakao place search into places. Exported for tests. */
export function toKakaoPlaces(answer: unknown, provider: 'kakao-keyword' | 'kakao-category', retrievedAt: string): { places: Place[], last: boolean } {
	const parsed = placesSchema.safeParse(answer)
	if (!parsed.success)
		throw new LookupError('upstream-invalid', provider, 'Kakao gave an answer that cannot be read')
	return {
		last: parsed.data.meta.is_end,
		places: parsed.data.documents.map((found): Place => ({
			id: `kakao:${found.id}`,
			name: found.place_name,
			// `음식점 > 한식 > 육류,고기`: the path from the broad kind to the narrow one.
			kinds: found.category_name
				? found.category_name.split('>').map(part => part.trim()).filter(Boolean)
				: [],
			address: found.road_address_name || found.address_name || '',
			lat: Number(found.y),
			lon: Number(found.x),
			...(found.distance && /^\d+$/.test(found.distance) && {
				distanceM: Number(found.distance),
			}),
			// Kakao's own page of the place, with its hours, menu and reviews. Not the venue's site.
			...(found.place_url && {
				website: found.place_url.replace(/^http:/, 'https:'),
			}),
			source: SOURCE,
			retrievedAt,
		})),
	}
}

export interface KakaoSearch {
	around: Point
	/** Only kinds that have a Kakao category. */
	kinds: PlaceKind[]
	radiusM: number
	limit: number
	name?: string
}

/**
 * Places around a point in South Korea, nearest first, with names and
 * addresses in Korean. With a name, the places of that name; with a name
 * and no kind, any place of that name. Kakao gives no opening hours and no
 * ratings: the link on each place leads to its page on Kakao Map.
 */
export async function kakaoPlaces({ around, kinds, radiusM, limit, name }: KakaoSearch): Promise<Place[]> {
	const codes = [
		...new Set(kinds.flatMap(kind => KAKAO_CATEGORIES[kind] ?? [])),
	]
	const query = name?.trim()
	const searches: (string | undefined)[] = codes.length > 0
		? codes
		: query
			? [undefined]
			: []
	const provider = query
		? 'kakao-keyword'
		: 'kakao-category'
	const lists = await Promise.all(searches.map(async (code) => {
		const places: Place[] = []
		for (let page = 1; places.length < limit && page <= Math.ceil(limit / PAGE); page++) {
			const url = new URL(`https://dapi.kakao.com/v2/local/search/${query ? 'keyword' : 'category'}.json`)
			if (query)
				url.searchParams.set('query', query)
			if (code)
				url.searchParams.set('category_group_code', code)
			url.searchParams.set('x', around.lon.toFixed(5))
			url.searchParams.set('y', around.lat.toFixed(5))
			url.searchParams.set('radius', String(Math.min(Math.max(Math.round(radiusM), 100), 20_000)))
			url.searchParams.set('sort', 'distance')
			url.searchParams.set('size', String(PAGE))
			url.searchParams.set('page', String(page))
			const found = await ask(provider, url, answer => toKakaoPlaces(answer, provider, new Date().toISOString()))
			places.push(...found.places)
			if (found.last)
				break
		}
		return places
	}))
	const seen = new Set<string>()
	return lists
		.flat()
		.filter(place => !seen.has(place.id) && seen.add(place.id))
		.sort((a, b) => (a.distanceM ?? Infinity) - (b.distanceM ?? Infinity))
		.slice(0, limit)
}

const routesSchema = z.object({
	status: z.string(),
	properties: z.object({
		landingURL: z.string().optional(),
	}).optional(),
	routes: z.array(z.object({
		properties: z.object({
			totalTime: z.number().min(0),
			totalDistance: z.number().min(0).optional(),
			transfers: z.number().int().min(0).optional(),
			fare: z.object({
				value: z.number().min(0).optional(),
			}).optional(),
		}),
		steps: z.array(z.object({
			properties: z.object({
				type: z.string().min(1),
				time: z.number().min(0).optional(),
				stops: z.array(z.object({
					name: z.string(),
				})).optional(),
				vehicles: z.array(z.object({
					name: z.string().optional(),
					type: z.string().optional(),
				})).optional(),
			}),
		})).min(1),
	})).optional(),
})

export interface KakaoStep {
	/** `BUS`, `SUBWAY` or `WALKING`. */
	mode: string
	minutes: number | null
	/** Every line that runs this stretch, as signed, with Kakao's kind of it behind: `76 (마을)`. */
	lines: string[]
	from: string | null
	to: string | null
}

export interface KakaoRoute {
	minutes: number
	transfers: number | null
	/** The fare for one adult in South Korean won, when Kakao gives one. */
	fareKrw: number | null
	steps: KakaoStep[]
}

export interface KakaoRoutes {
	routes: KakaoRoute[]
	/** The same search on Kakao Map, with departure times. */
	link: string | null
	source: string
	retrievedAt: string
}

/** What is said when Kakao knows no way between two points. */
export const NO_KAKAO_ROUTE = 'Kakao Map found no public transport route between these two points.'
const MAX_ROUTES = 3

/** Turn a Kakao route answer into routes, quickest first. Exported for tests. */
export function toKakaoRoutes(answer: unknown, retrievedAt: string): KakaoRoutes {
	const parsed = routesSchema.safeParse(answer)
	if (!parsed.success)
		throw new LookupError('upstream-invalid', 'kakao-transit', 'Kakao gave a route answer that cannot be read')
	const { status, properties, routes = [] } = parsed.data
	// NO_RESULTS, or an end with no stop in reach.
	if (status !== 'OK' || routes.length === 0)
		throw new LookupError('unsupported-region', 'kakao-transit', NO_KAKAO_ROUTE)
	return {
		routes: routes
			.sort((a, b) => a.properties.totalTime - b.properties.totalTime)
			.slice(0, MAX_ROUTES)
			.map(route => ({
				minutes: Math.round(route.properties.totalTime / 60),
				transfers: route.properties.transfers ?? null,
				fareKrw: route.properties.fare?.value ?? null,
				steps: route.steps.map(({ properties: step }) => ({
					mode: step.type,
					minutes: step.time === undefined
						? null
						: Math.round(step.time / 60),
					// Kakao names a line once for each train it could be; once is enough.
					lines: [
						...new Set((step.vehicles ?? []).flatMap(vehicle => vehicle.name
							? `${vehicle.name}${vehicle.type
								? ` (${vehicle.type})`
								: ''}`
							: [])),
					],
					from: step.stops?.[0]?.name ?? null,
					to: step.stops?.at(-1)?.name ?? null,
				})),
			})),
		link: properties?.landingURL ?? null,
		source: SOURCE,
		retrievedAt,
	}
}

/**
 * Public transport routes between two points in South Korea: up to three,
 * quickest first, with lines, changes and the fare. Kakao's route search
 * takes no date and no time, so these are routes and how long they take, not
 * departures: nothing here says when a bus leaves or whether it runs at night.
 */
export async function kakaoRoutes({ from, to }: { from: Point, to: Point }): Promise<KakaoRoutes> {
	const url = new URL('https://dapi.kakao.com/v2/routing/publictraffic')
	url.searchParams.set('start_x', from.lon.toFixed(5))
	url.searchParams.set('start_y', from.lat.toFixed(5))
	url.searchParams.set('end_x', to.lon.toFixed(5))
	url.searchParams.set('end_y', to.lat.toFixed(5))
	return ask('kakao-transit', url, answer => toKakaoRoutes(answer, new Date().toISOString()))
}
