import type { Point } from './places'
import process from 'node:process'
import { z } from 'zod'
import { DAY_MS, httpFailure, LookupError, lookups } from '../cache'
import { distanceKm } from './airports'
import { namesIn, plain } from './names'

/**
 * The most requests a month to each of the two billed kinds of request.
 * Google gives each its own 1,000 free a month, then bills per 1,000: 20 USD
 * for "Place Details Enterprise", 35 USD for "Text Search Enterprise"
 * (Google's price list, read 2026-12-04). Google's count and this one are not
 * the same counter, and two servers run during a deploy: 800 leaves room.
 */
export const MONTHLY_CAP = 800
/** How long a place's Google id is kept. The id is the one thing Google allows keeping. */
const ID_DAYS = 7
/** A rating, hours or a website in the field mask makes a request an "Enterprise" one. */
const FIELDS = [
	'id',
	'displayName',
	'rating',
	'userRatingCount',
	'regularOpeningHours',
	'websiteUri',
	'googleMapsUri',
	'location',
]

/** A moment of Google's week: day 0 is Sunday. */
const clockSchema = z.object({
	day: z.number().int().min(0).max(6),
	hour: z.number().int().min(0).max(23),
	minute: z.number().int().min(0).max(59),
})
interface Period { open: z.infer<typeof clockSchema>, close?: z.infer<typeof clockSchema> }

const DAYS = [
	'Su',
	'Mo',
	'Tu',
	'We',
	'Th',
	'Fr',
	'Sa',
]
const two = (n: number): string => String(n).padStart(2, '0')

/**
 * Google's opening periods in OpenStreetMap's `opening_hours` syntax, so one
 * reader judges both. A period that runs past midnight stays with the day it
 * opens on. Undefined for what the syntax here does not carry: no periods, or
 * one that stays open for more than a day.
 */
export function asOpeningHours(periods: Period[] | undefined): string | undefined {
	if (!periods?.length)
		return undefined
	// Google writes "always open" as one period that opens on Sunday at midnight and never closes.
	if (periods.some(period => !period.close)) {
		return periods.length === 1
			? '24/7'
			: undefined
	}
	const byDay = new Map<number, string[]>()
	for (const { open, close } of periods) {
		const days = (close!.day - open.day + 7) % 7
		const later = close!.hour * 60 + close!.minute > open.hour * 60 + open.minute
		// The same day and later, or the next day and not later: anything else is open for longer than a day.
		if (days > 1 || (days === 0) !== later)
			return undefined
		const overnight = days === 1
		// Closing at midnight is the end of the opening day.
		const end = overnight && close!.hour === 0 && close!.minute === 0
			? '24:00'
			: `${two(close!.hour)}:${two(close!.minute)}`
		byDay.set(open.day, [
			...byDay.get(open.day) ?? [],
			`${two(open.hour)}:${two(open.minute)}-${end}`,
		])
	}
	// Monday first, and one rule per day: a second rule for a day would replace the first.
	return [1, 2, 3, 4, 5, 6, 0]
		.filter(day => byDay.has(day))
		.map(day => `${DAYS[day]} ${byDay.get(day)!.sort().join(',')}`)
		.join('; ')
}

/** The fields read of one place, as Google documents them. */
const placeSchema = z.object({
	id: z.string().min(1),
	displayName: z.object({
		text: z.string().min(1),
	}),
	rating: z.number().min(1).max(5).optional(),
	userRatingCount: z.number().int().min(0).optional(),
	regularOpeningHours: z.object({
		weekdayDescriptions: z.array(z.string()).optional(),
		periods: z.array(z.object({
			open: clockSchema,
			close: clockSchema.optional(),
		})).optional(),
	}).optional(),
	websiteUri: z.string().optional(),
	googleMapsUri: z.string().optional(),
	location: z.object({
		latitude: z.number().min(-90).max(90),
		longitude: z.number().min(-180).max(180),
	}).optional(),
})
type GooglePlace = z.infer<typeof placeSchema>
/** A Text Search (New) answer. Nothing found is an empty object. */
export const detailsSchema = z.object({
	places: z.array(placeSchema).optional(),
})
const idsSchema = z.object({
	places: z.array(z.object({
		id: z.string().min(1),
	})).optional(),
})

/** What Google says about one place. A field that is missing means Google does not say. */
export interface PlaceDetails {
	id: string
	name: string
	/** One to five stars. Missing means no rating, which says nothing about the place. */
	rating?: number
	/** How many people rated it. */
	ratings?: number
	/** One line per weekday, as Google writes them: `Monday: 10:00 AM – 6:00 PM`. */
	hours?: string[]
	/** The same hours in OpenStreetMap's syntax, for code to judge a time by. */
	openingHours?: string
	website?: string
	mapsUrl?: string
	source: string
	retrievedAt: string
}

type Provider = 'google-place-ids' | 'google-place-details' | 'google-places'

/** One request to Google Places, read through a schema. Undefined when Google has no such place. */
async function ask<T>(provider: Provider, url: string, init: RequestInit, fields: string, schema: z.ZodType<T>): Promise<T | undefined> {
	const res = await fetch(url, {
		...init,
		headers: {
			'Content-Type': 'application/json',
			'X-Goog-Api-Key': process.env.GOOGLE_MAPS_API_KEY!,
			'X-Goog-FieldMask': fields,
		},
		signal: AbortSignal.timeout(15_000),
	})
	if (res.status === 404)
		return undefined
	if (!res.ok)
		throw httpFailure(provider, res.status, `Google Places request failed (${res.status})`)
	const body = schema.safeParse(await res.json().catch(() => undefined))
	if (!body.success)
		throw new LookupError('upstream-invalid', provider, 'Google Places gave an answer that cannot be read')
	return body.data
}

const SEARCH = 'https://places.googleapis.com/v1/places:searchText'

/**
 * Rating, number of ratings, hours and links of one place from Google
 * Places. Nothing when Google does not find it. Needs `GOOGLE_MAPS_API_KEY`.
 *
 * Two requests where one would do, because of how Google bills. A search
 * that asks for the id alone is free without a limit, and the id may be
 * kept. The details of an id are billed apart from a search that returns
 * details, each with its own free allowance. So: find the id (free, kept a
 * week), then ask for its details. When that allowance is used up, or the id
 * went stale, one search returns the details and spends the other allowance.
 * Google forbids keeping what it says about a place, so details are never
 * stored: every call is a request, counted against the day and the month.
 */
export async function placeDetails(asked: { name: string, near?: Point }): Promise<PlaceDetails | undefined> {
	const found = await lookUp(asked)
	return found && told(found)
}

async function lookUp({ name, near }: { name: string, near?: Point }): Promise<GooglePlace | undefined> {
	if (!process.env.GOOGLE_MAPS_API_KEY)
		throw new LookupError('not-configured', 'google-places', 'GOOGLE_MAPS_API_KEY is not set')
	const question = {
		textQuery: name,
		pageSize: 1,
		...(near && {
			locationBias: {
				circle: {
					center: { latitude: near.lat, longitude: near.lon },
					radius: 500,
				},
			},
		}),
	}
	const search = {
		method: 'POST',
		body: JSON.stringify(question),
	}
	let found: GooglePlace | undefined
	try {
		const { id } = await lookups.cached('google-place-ids', search.body, ID_DAYS * DAY_MS, async () => {
			const ids = await ask('google-place-ids', SEARCH, search, 'places.id', idsSchema)
			return { id: ids?.places?.[0]?.id ?? null }
		})
		if (!id)
			return undefined
		// Null, not undefined: the cache hands on what can be written down.
		found = await lookups.cached('google-place-details', id, 0, async () =>
			await ask('google-place-details', `https://places.googleapis.com/v1/places/${encodeURIComponent(id)}`, {}, FIELDS.join(','), placeSchema) ?? null, {
			store: false,
			monthlyCap: MONTHLY_CAP,
		}) ?? undefined
	}
	catch (error) {
		if (!(error instanceof LookupError && error.kind === 'quota'))
			throw error
	}
	if (!found) {
		const answer = await lookups.cached('google-places', search.body, 0, async () =>
			await ask('google-places', SEARCH, search, FIELDS.map(field => `places.${field}`).join(','), detailsSchema) ?? {}, {
			store: false,
			monthlyCap: MONTHLY_CAP,
		})
		found = answer.places?.[0]
	}
	return found
}

function told(found: GooglePlace): PlaceDetails {
	const hours = found.regularOpeningHours?.weekdayDescriptions
	const openingHours = asOpeningHours(found.regularOpeningHours?.periods)
	return {
		id: found.id,
		name: found.displayName.text,
		...(found.rating !== undefined && { rating: found.rating }),
		...(found.userRatingCount !== undefined && { ratings: found.userRatingCount }),
		...(hours?.length && { hours }),
		...(openingHours && { openingHours }),
		...(found.websiteUri && { website: found.websiteUri }),
		...(found.googleMapsUri && { mapsUrl: found.googleMapsUri }),
		source: 'Google Places',
		retrievedAt: new Date().toISOString(),
	}
}

/** How long a plan's check remembers what Google said: a little longer than a plan may run. */
const REMEMBER_MS = 15 * 60 * 1000
/** How far Google's place may lie from a stop and still be taken for it. A stop may stand at a gate or a square's edge. */
export const SAME_PLACE_M = 300
const remembered = new Map<string, { at: number, hours: string | undefined }>()

/**
 * A place's hours from Google, in OpenStreetMap's syntax, for the check of a
 * day plan. A plan is checked twice, before and after its repair, and asks
 * for the same stops both times: the answer is remembered in this process for
 * as long as a plan may run, and written nowhere.
 *
 * The search is only biased towards the stop, so its first answer may be a
 * namesake across town, or the museum's own café next door. Hours count for
 * the stop only when Google puts the place within reach of it and calls it
 * by exactly the stop's name, accents, case and punctuation aside: a longer
 * name that holds it is another place; otherwise there are none, and the stop stays open to
 * the map or unconfirmed.
 */
export async function googleHours({ name, lat, lon }: Point & { name: string }, now: number = Date.now()): Promise<string | undefined> {
	const key = `${name.trim().toLowerCase()}@${lat.toFixed(4)},${lon.toFixed(4)}`
	for (const [old, { at }] of remembered) {
		if (now - at > REMEMBER_MS)
			remembered.delete(old)
	}
	const known = remembered.get(key)
	if (known)
		return known.hours
	const found = await lookUp({
		name,
		near: { lat, lon },
	})
	const at = found?.location
	const hours = found && at && distanceKm({ lat, lon }, { lat: at.latitude, lon: at.longitude }) * 1000 <= SAME_PLACE_M
		&& namesIn(name).some(written => plain(written) !== '' && plain(written) === plain(found.displayName.text))
		? told(found).openingHours
		: undefined
	remembered.set(key, { at: now, hours })
	return hours
}
