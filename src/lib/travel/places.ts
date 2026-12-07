import process from 'node:process'
import { z } from 'zod'
import { DAY_MS, LookupError } from '../cache'
import { inKorea, KAKAO_CATEGORIES, kakaoPlaces, kakaoSetUp } from './kakao'
import { cachedJson } from './lookup'
import { sitelinks } from './notability'

/** A point on the map. */
export interface Point {
	lat: number
	lon: number
}

/** Where a name was found on the map. */
export interface FoundLocation extends Point {
	name: string
	address: string
	countryCode: string
	/** The town or city it is in, in English, when the source says. */
	city?: string
	/** IANA name, such as `Europe/Berlin`. Empty when the source does not say. */
	timezone: string
	/** Which map service answered. */
	source: string
	/** Set when the map says its match is not the place asked for, but the town around it or a near namesake. */
	unsure?: string
}

/** A place from the map. A field that is missing means the map does not say, not "no". */
export interface Place extends Point {
	id: string
	/** The English name with the local one behind it where they differ: `Longshan Temple (艋舺龍山寺)`. */
	name: string
	kinds: string[]
	address: string
	/** Metres from the point searched around. */
	distanceM?: number
	website?: string
	/** As written in OpenStreetMap, such as `Mo-Fr 09:00-18:00`. Often missing or out of date. */
	openingHours?: string
	wheelchair?: 'yes' | 'limited' | 'no'
	/** Diets the place says it caters for, such as `vegan`. */
	diets?: string[]
	/** The place's Wikidata entry, such as `Q215003`. Only places someone wrote about have one. */
	wikidata?: string
	/**
	 * How many Wikipedia language editions and sister projects write about the
	 * place. Only on a search ranked by it, and only with a Wikidata entry:
	 * missing means not known to be notable, not "not worth it".
	 */
	notability?: number
	source: string
	retrievedAt: string
}

/** What a traveler looks for, and the Geoapify categories that cover it. */
export const PLACE_KINDS = {
	sights: ['tourism.sights', 'tourism.attraction'],
	viewpoints: ['tourism.attraction.viewpoint'],
	museums: ['entertainment.museum', 'entertainment.culture.gallery'],
	culture: ['entertainment.culture', 'heritage'],
	nature: ['natural', 'leisure.park', 'national_park'],
	beaches: ['beach'],
	family: [
		'entertainment.zoo',
		'entertainment.aquarium',
		'entertainment.theme_park',
		'leisure.playground',
	],
	restaurants: ['catering.restaurant'],
	cafes: ['catering.cafe'],
	bars: ['catering.bar', 'catering.pub'],
	markets: ['commercial.marketplace', 'commercial.food_and_drink'],
	shopping: ['commercial.shopping_mall', 'commercial.department_store'],
	lodging: [
		'accommodation.hotel',
		'accommodation.guest_house',
		'accommodation.hostel',
		'accommodation.apartment',
	],
	stations: ['public_transport.train', 'public_transport.subway'],
	airports: ['airport'],
} as const satisfies Record<string, readonly string[]>

export type PlaceKind = keyof typeof PLACE_KINDS

const SOURCE = 'OpenStreetMap via Geoapify'
/** What is around a spot is kept a day: places open, close and change their hours. */
const PLACES_MAX_AGE_MS = DAY_MS
/** Where a name is on the map is kept a week. */
const POSITION_MAX_AGE_MS = 7 * DAY_MS
/** Sent to the community servers asked without a key, so they can tell who is asking. */
export const USER_AGENT = 'travel-helpers (personal; https://github.com/LekoArts/travel-helpers)'

/** A field that is left out when the map filled it with something else than expected. */
const maybe = <T extends z.ZodType>(kind: T) => kind.optional().catch(undefined)

/**
 * What is read from a Geoapify answer. Checked before an answer is stored, and
 * only this much is stored. The map's data is hand-entered: a describing
 * field of the wrong kind is dropped, not a reason to refuse the places around it.
 */
const propertiesSchema = z.object({
	place_id: maybe(z.string()),
	name: maybe(z.string()),
	name_international: maybe(z.object({
		en: maybe(z.string()),
	})),
	formatted: maybe(z.string()),
	address_line2: maybe(z.string()),
	city: maybe(z.string()),
	country_code: maybe(z.string()),
	// Without a position an entry is no answer: such an answer is refused whole, and what is stored stays.
	lat: z.number().min(-90).max(90),
	lon: z.number().min(-180).max(180),
	distance: maybe(z.number()),
	categories: maybe(z.array(z.string())),
	website: maybe(z.string()),
	opening_hours: maybe(z.string()),
	disused: maybe(z.boolean()),
	timezone: maybe(z.object({
		name: maybe(z.string()),
	})),
	facilities: maybe(z.object({
		wheelchair: maybe(z.boolean()),
	})),
	catering: maybe(z.object({
		diet: maybe(z.record(z.string(), z.unknown())),
	})),
	wiki_and_media: maybe(z.object({
		wikidata: maybe(z.string().regex(/^Q\d+$/)),
	})),
})
type GeoapifyProperties = z.infer<typeof propertiesSchema>
export const locationsSchema = z.object({
	results: z.array(propertiesSchema.extend({
		rank: z.object({
			confidence: z.number().optional(),
			confidence_building_level: z.number().optional(),
			match_type: z.string().optional(),
		}).optional(),
	})),
	/** How Geoapify read the question: `housenumber` is set when it asked for one building. */
	query: z.object({
		parsed: z.object({
			housenumber: z.string().optional(),
		}).optional(),
	}).optional(),
})
export const placesSchema = z.object({
	features: z.array(z.object({
		properties: propertiesSchema.extend({
			place_id: z.string().min(1),
		}),
	})),
})

function wheelchairOf(properties: GeoapifyProperties): Place['wheelchair'] {
	const categories = properties.categories ?? []
	if (categories.includes('wheelchair.yes'))
		return 'yes'
	if (categories.includes('wheelchair.limited'))
		return 'limited'
	if (categories.includes('no_wheelchair') || properties.facilities?.wheelchair === false)
		return 'no'
	return undefined
}

/** One place from a Geoapify feature, or nothing for one without a name or position, or one that closed down. */
export function toPlace(properties: GeoapifyProperties, retrievedAt: string): Place | undefined {
	const { place_id, name, lat, lon } = properties
	if (!place_id || !name || typeof lat !== 'number' || typeof lon !== 'number' || properties.disused)
		return undefined
	const diets = Object.entries(properties.catering?.diet ?? {}).filter(([, offered]) => offered === true).map(([diet]) => diet)
	const wheelchair = wheelchairOf(properties)
	const english = properties.name_international?.en
	return {
		id: place_id,
		name: english && english !== name
			? `${english} (${name})`
			: name,
		// The category list repeats every parent and mixes in facility flags.
		kinds: (properties.categories ?? []).filter(category => !/^(?:wheelchair|no_wheelchair|vegan|vegetarian|halal|kosher|gluten_free|sugar_free|internet_access|fee|no_fee|dogs|no-dogs|access|building)\b/.test(category)),
		lat,
		lon,
		address: properties.address_line2 ?? properties.formatted ?? '',
		...(typeof properties.distance === 'number' && { distanceM: properties.distance }),
		...(properties.website && { website: properties.website }),
		...(properties.opening_hours && { openingHours: properties.opening_hours }),
		...(wheelchair && { wheelchair }),
		...(diets.length > 0 && { diets }),
		...(properties.wiki_and_media?.wikidata && { wikidata: properties.wiki_and_media.wikidata }),
		source: SOURCE,
		retrievedAt,
	}
}

async function geoapify<T>(path: string, params: Record<string, string>, schema: z.ZodType<T>, maxAgeMs: number, version = 'v2'): Promise<T & { retrievedAt: string }> {
	const apiKey = process.env.GEOAPIFY_API_KEY
	if (!apiKey)
		throw new LookupError('not-configured', 'geoapify', 'GEOAPIFY_API_KEY is not set')
	const url = new URL(`https://api.geoapify.com${path}`)
	for (const [name, value] of Object.entries(params))
		url.searchParams.set(name, value)
	// The key stays out of the cache key and out of error messages.
	const key = `${version}:geoapify:${url}`
	const requestUrl = new URL(url)
	requestUrl.searchParams.set('apiKey', apiKey)
	const { data, retrievedAt } = await cachedJson({
		provider: 'geoapify',
		key,
		maxAgeMs,
		url: requestUrl,
		schema,
	})
	return {
		...data,
		retrievedAt,
	}
}

/** What is read from a Photon answer. Checked before an answer is stored. */
export const photonSchema = z.object({
	features: z.array(z.object({
		geometry: z.object({
			// Longitude first.
			coordinates: z.tuple([
				z.number().min(-180).max(180),
				z.number().min(-90).max(90),
			]),
		}),
		properties: z.object({
			name: maybe(z.string()),
			street: maybe(z.string()),
			city: maybe(z.string()),
			country: maybe(z.string()),
			countrycode: maybe(z.string()),
		}),
	})),
})

/** What is read from Open-Meteo's place search, asked for a city's time zone. */
export const zonesSchema = z.object({
	results: z.array(z.object({
		country_code: maybe(z.string()),
		timezone: maybe(z.string()),
	})).optional(),
})

/** The time zone of a city, by its name and country. Empty when it cannot be told: a missing zone never fails a search. */
async function zoneOf(city: string, countryCode: string): Promise<string> {
	const url = new URL('https://geocoding-api.open-meteo.com/v1/search')
	url.searchParams.set('name', city)
	url.searchParams.set('count', '5')
	try {
		const { data } = await cachedJson({
			provider: 'open-meteo',
			key: `v2:zone:${url}`,
			maxAgeMs: 30 * DAY_MS,
			url,
			schema: zonesSchema,
		})
		return (data.results ?? []).find(result => result.country_code?.toUpperCase() === countryCode)?.timezone ?? ''
	}
	catch {
		return ''
	}
}

/** The second source for a position: Photon, a community server on OpenStreetMap data. It knows no time zones. */
async function photonLocation(text: string): Promise<FoundLocation | undefined> {
	const url = new URL('https://photon.komoot.io/api/')
	url.searchParams.set('q', text)
	url.searchParams.set('limit', '1')
	url.searchParams.set('lang', 'en')
	const { data } = await cachedJson({
		provider: 'photon',
		key: `v2:photon:${url}`,
		maxAgeMs: POSITION_MAX_AGE_MS,
		url,
		init: {
			headers: { 'User-Agent': USER_AGENT },
		},
		schema: photonSchema,
	})
	const found = data.features[0]
	if (!found)
		return undefined
	const { name, street, city, country, countrycode } = found.properties
	const countryCode = (countrycode ?? '').toUpperCase()
	return {
		name: name ?? text,
		address: [
			...new Set([name, street, city, country]),
		].filter(Boolean).join(', '),
		lat: found.geometry.coordinates[1],
		lon: found.geometry.coordinates[0],
		countryCode,
		...(city && { city }),
		timezone: city && countryCode
			? await zoneOf(city, countryCode)
			: '',
		source: 'OpenStreetMap via Photon',
	}
}

/** What is read from Open-Meteo's place search, asked for a position and its time zone. */
export const locationsFromOpenMeteoSchema = z.object({
	results: z.array(z.object({
		name: z.string(),
		latitude: z.number().min(-90).max(90),
		longitude: z.number().min(-180).max(180),
		country_code: maybe(z.string()),
		admin1: maybe(z.string()),
		country: maybe(z.string()),
		timezone: maybe(z.string()),
	})).optional(),
})

/** The third source for a position, and the one that needs no key at all. */
async function openMeteoLocation(text: string): Promise<FoundLocation | undefined> {
	const url = new URL('https://geocoding-api.open-meteo.com/v1/search')
	url.searchParams.set('name', text)
	url.searchParams.set('count', '5')
	url.searchParams.set('language', 'en')
	const { data } = await cachedJson({
		provider: 'open-meteo',
		key: `v2:location:${url}`,
		maxAgeMs: POSITION_MAX_AGE_MS,
		url,
		schema: locationsFromOpenMeteoSchema,
	})
	const found = data.results?.[0]
	if (!found)
		return undefined
	return {
		name: found.name,
		address: [
			...new Set([found.name, found.admin1, found.country]),
		].filter(Boolean).join(', '),
		lat: found.latitude,
		lon: found.longitude,
		countryCode: (found.country_code ?? '').toUpperCase(),
		timezone: found.timezone ?? '',
		source: 'Open-Meteo',
	}
}

/** True for a failure a second source may make up for: the first is not set up, out of requests, slow or down. */
export function worthAskingElsewhere(error: unknown): boolean {
	return error instanceof LookupError
		&& (error.kind === 'not-configured' || error.kind === 'quota' || error.kind === 'timeout' || error.kind === 'transient')
}

/** Geoapify's match types that fell back from the place asked for to the area around it. */
const COARSE_MATCHES = new Set(['match_by_postcode', 'match_by_city_or_disrict', 'match_by_country_or_state'])

/**
 * Whether Geoapify says its match is not the place asked for: "Seoul Square,
 * Seoul" came back as Seoul itself, matched by the city with confidence 0.5.
 * An address whose house it did not find comes back as a full match of the
 * street, with no confidence in the building: Geoapify's own reading of the
 * question says whether a house was asked for, so "West 42nd Street" is a
 * street and "Rua Augusta, 900" an address.
 */
function isUnsure(rank: z.infer<typeof locationsSchema>['results'][number]['rank'], askedHouse: boolean): boolean {
	if (rank === undefined)
		return false
	return (rank.confidence ?? 1) < 0.5
		|| COARSE_MATCHES.has(rank.match_type ?? '')
		|| (askedHouse && (rank.match_type === 'match_by_street' || (rank.confidence_building_level ?? 0) < 0.5))
}

/**
 * Find a place name or address on the map. Nothing when the map does not
 * know it. Asks Photon, then Open-Meteo, when Geoapify has no key or is out of
 * requests, slow or down.
 */
export async function findLocation(text: string): Promise<FoundLocation | undefined> {
	let results: z.infer<typeof locationsSchema>['results'] | undefined
	let query: z.infer<typeof locationsSchema>['query']
	let firstFailure: LookupError | undefined
	try {
		// v3 keeps the city, which v2 answers did not; v4 keeps how Geoapify read the question.
		({ results, query } = await geoapify('/v1/geocode/search', {
			text,
			limit: '1',
			format: 'json',
			lang: 'en',
		}, locationsSchema, POSITION_MAX_AGE_MS, 'v4'))
	}
	catch (error) {
		if (!worthAskingElsewhere(error))
			throw error
		firstFailure = error as LookupError
	}
	const found = results?.[0]
	if (found) {
		return {
			name: found.name ?? text,
			address: found.formatted ?? '',
			lat: found.lat,
			lon: found.lon,
			countryCode: (found.country_code ?? '').toUpperCase(),
			...(found.city && { city: found.city }),
			timezone: found.timezone?.name ?? '',
			source: SOURCE,
			...(isUnsure(found.rank, Boolean(query?.parsed?.housenumber)) && {
				unsure: `The map did not find "${text}" itself and gave ${found.name
					? `"${found.name}"`
					: 'a place'} (${found.formatted ?? 'no address'}) instead, which may be the town around it or another place of a similar name. Do not use its position as the place asked for: ask again with the street or district, or find the place by its own name.`,
			}),
		}
	}
	// Geoapify is not set up, cannot answer, or does not know the name.
	for (const fallback of [photonLocation, openMeteoLocation]) {
		try {
			const location = await fallback(text)
			if (location)
				return location
		}
		catch {
			// The first source's failure is the one to report when every source fails.
		}
	}
	if (firstFailure)
		throw firstFailure
	return undefined
}

export interface PlaceSearch {
	around: Point
	kinds: PlaceKind[]
	/** Metres, at most 20,000. */
	radiusM: number
	/** At most 40. */
	limit: number
	/** `near`: nearest first. `notable`: best known first, see `byNotability`. Nearest first when left out. */
	rank?: 'near' | 'notable'
	/** Only places with this name. */
	name?: string
}

/** The most places one search answers with. */
const MOST = 40

/** Best known first, then nearest. A place without a count comes after every place with one. */
export function byNotability(places: Place[], counts: Record<string, number>): Place[] {
	return places
		.map((place) => {
			const notability = place.wikidata === undefined
				? undefined
				: counts[place.wikidata]
			return notability === undefined
				? place
				: { ...place, notability }
		})
		.sort((a, b) => (b.notability ?? -1) - (a.notability ?? -1) || (a.distanceM ?? Infinity) - (b.distanceM ?? Infinity))
}

/**
 * Places of the given kinds around a point, nearest first. Ranked by
 * `notable`, the nearest 40 are fetched whatever the limit, counted at
 * Wikidata and put best known first; the limit cuts after that.
 *
 * In South Korea, with Kakao set up, the kinds Kakao has a category for come
 * from Kakao Map and the rest from Geoapify. Not for `notable`: Kakao has no
 * Wikidata entries to count. When Kakao fails or finds nothing, Geoapify
 * answers for every kind as it does elsewhere.
 */
export async function findPlaces({ around, kinds, radiusM, limit, rank = 'near', name }: PlaceSearch): Promise<Place[]> {
	const most = Math.min(Math.max(Math.round(limit), 1), MOST)
	const point = `${around.lon.toFixed(4)},${around.lat.toFixed(4)}`
	const mapped = async (wanted: PlaceKind[]): Promise<Place[]> => {
		const { features, retrievedAt } = await geoapify('/v2/places', {
			categories: [
				...new Set(wanted.flatMap(kind => PLACE_KINDS[kind])),
			].join(','),
			filter: `circle:${point},${Math.min(Math.max(Math.round(radiusM), 100), 20_000)}`,
			bias: `proximity:${point}`,
			limit: String(rank === 'notable'
				? MOST
				: most),
			lang: 'en',
			...(name?.trim() && {
				name: name.trim(),
			}),
		}, placesSchema, PLACES_MAX_AGE_MS)
		return features.flatMap(feature => toPlace(feature.properties, retrievedAt) ?? [])
	}
	const atKakao = kinds.filter(kind => KAKAO_CATEGORIES[kind])
	if (rank === 'near' && atKakao.length > 0 && kakaoSetUp() && inKorea(around)) {
		const found = await kakaoPlaces({
			around,
			kinds: atKakao,
			radiusM,
			limit: most,
			name,
		}).catch((error: unknown) => {
			if (error instanceof LookupError)
				return []
			throw error
		})
		if (found.length > 0) {
			const others = kinds.filter(kind => !KAKAO_CATEGORIES[kind])
			// What Kakao found is an answer on its own when the other map fails.
			const rest = others.length > 0
				? await mapped(others).catch(() => [])
				: []
			return [
				...found,
				...rest,
			]
				.sort((a, b) => (a.distanceM ?? Infinity) - (b.distanceM ?? Infinity))
				.slice(0, most)
		}
	}
	const places = await mapped(kinds)
	if (rank === 'near')
		return places
	return byNotability(places, await sitelinks(places.flatMap(place => place.wikidata ?? []))).slice(0, most)
}
