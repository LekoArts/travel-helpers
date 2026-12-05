import process from 'node:process'
import { z } from 'zod'
import { DAY_MS, lookups } from '../cache'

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
	/** IANA name, such as `Europe/Berlin`. */
	timezone: string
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
/** Streets and shops change slowly, and each search costs credits. */
const MAX_AGE_MS = 30 * DAY_MS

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
})
type GeoapifyProperties = z.infer<typeof propertiesSchema>
export const locationsSchema = z.object({
	results: z.array(propertiesSchema),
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
		source: SOURCE,
		retrievedAt,
	}
}

async function geoapify<T>(path: string, params: Record<string, string>, schema: z.ZodType<T>): Promise<T & { retrievedAt: string }> {
	const apiKey = process.env.GEOAPIFY_API_KEY
	if (!apiKey)
		throw new Error('GEOAPIFY_API_KEY is not set')
	const url = new URL(`https://api.geoapify.com${path}`)
	for (const [name, value] of Object.entries(params))
		url.searchParams.set(name, value)
	// The key stays out of the cache key and out of error messages.
	const key = url.toString()
	return lookups.cached('geoapify', key, MAX_AGE_MS, async () => {
		url.searchParams.set('apiKey', apiKey)
		const res = await fetch(url, {
			signal: AbortSignal.timeout(15_000),
		})
		if (!res.ok)
			throw new Error(`Geoapify request failed (${res.status})`)
		// Checked before it replaces a stored answer. Only what is read is kept.
		const body = schema.safeParse(await res.json())
		if (!body.success)
			throw new Error('Geoapify gave an answer that cannot be read')
		return {
			...body.data,
			retrievedAt: new Date().toISOString(),
		}
	})
}

/** Find a place name or address on the map. Nothing when the map does not know it. */
export async function findLocation(text: string): Promise<FoundLocation | undefined> {
	const { results } = await geoapify('/v1/geocode/search', {
		text,
		limit: '1',
		format: 'json',
		lang: 'en',
	}, locationsSchema)
	const found = results[0]
	if (!found)
		return undefined
	return {
		name: found.name ?? text,
		address: found.formatted ?? '',
		lat: found.lat,
		lon: found.lon,
		countryCode: (found.country_code ?? '').toUpperCase(),
		timezone: found.timezone?.name ?? '',
	}
}

export interface PlaceSearch {
	around: Point
	kinds: PlaceKind[]
	/** Metres, at most 20,000. */
	radiusM: number
	/** At most 40. */
	limit: number
}

/** Places of the given kinds around a point, nearest first. */
export async function findPlaces({ around, kinds, radiusM, limit }: PlaceSearch): Promise<Place[]> {
	const point = `${around.lon.toFixed(4)},${around.lat.toFixed(4)}`
	const { features, retrievedAt } = await geoapify('/v2/places', {
		categories: [
			...new Set(kinds.flatMap(kind => PLACE_KINDS[kind])),
		].join(','),
		filter: `circle:${point},${Math.min(Math.max(Math.round(radiusM), 100), 20_000)}`,
		bias: `proximity:${point}`,
		limit: String(Math.min(Math.max(Math.round(limit), 1), 40)),
		lang: 'en',
	}, placesSchema)
	return features.flatMap(feature => toPlace(feature.properties, retrievedAt) ?? [])
}
