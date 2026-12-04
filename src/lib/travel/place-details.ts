import type { Point } from './places'
import process from 'node:process'
import { z } from 'zod'
import { httpFailure, LookupError, lookups } from '../cache'

/**
 * The most requests a month. Text Search with a rating or hours in the field
 * mask is billed as "Text Search Enterprise": 1,000 requests a month are
 * free, then 35 USD per 1,000 (Google's price list, read 2026-12-04). Half
 * the free allowance leaves room for a second server and a miscount.
 */
export const MONTHLY_CAP = 500
const FIELDS = [
	'id',
	'displayName',
	'rating',
	'userRatingCount',
	'regularOpeningHours',
	'websiteUri',
	'googleMapsUri',
]

/** The fields read from a Text Search (New) answer, as Google documents them. Nothing found is an empty object. */
export const detailsSchema = z.object({
	places: z.array(z.object({
		id: z.string().min(1),
		displayName: z.object({
			text: z.string().min(1),
		}),
		rating: z.number().min(1).max(5).optional(),
		userRatingCount: z.number().int().min(0).optional(),
		regularOpeningHours: z.object({
			weekdayDescriptions: z.array(z.string()).optional(),
		}).optional(),
		websiteUri: z.string().optional(),
		googleMapsUri: z.string().optional(),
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
	website?: string
	mapsUrl?: string
	source: string
	retrievedAt: string
}

/**
 * Rating, number of ratings, hours and links of one place from Google
 * Places. Nothing when Google does not find it. Needs `GOOGLE_MAPS_API_KEY`.
 * Google forbids keeping its content, so an answer is never stored: every
 * call is a request, counted against the day and the month.
 */
export async function placeDetails({ name, near }: { name: string, near?: Point }): Promise<PlaceDetails | undefined> {
	const apiKey = process.env.GOOGLE_MAPS_API_KEY
	if (!apiKey)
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
	const { places } = await lookups.cached('google-places', JSON.stringify(question), 0, async () => {
		const res = await fetch('https://places.googleapis.com/v1/places:searchText', {
			method: 'POST',
			headers: {
				'Content-Type': 'application/json',
				'X-Goog-Api-Key': apiKey,
				'X-Goog-FieldMask': FIELDS.map(field => `places.${field}`).join(','),
			},
			body: JSON.stringify(question),
			signal: AbortSignal.timeout(15_000),
		})
		if (!res.ok)
			throw httpFailure('google-places', res.status, `Google Places request failed (${res.status})`)
		const body = detailsSchema.safeParse(await res.json().catch(() => undefined))
		if (!body.success)
			throw new LookupError('upstream-invalid', 'google-places', 'Google Places gave an answer that cannot be read')
		return body.data
	}, { store: false, monthlyCap: MONTHLY_CAP })
	const found = places?.[0]
	if (!found)
		return undefined
	const hours = found.regularOpeningHours?.weekdayDescriptions
	return {
		id: found.id,
		name: found.displayName.text,
		...(found.rating !== undefined && { rating: found.rating }),
		...(found.userRatingCount !== undefined && { ratings: found.userRatingCount }),
		...(hours?.length && { hours }),
		...(found.websiteUri && { website: found.websiteUri }),
		...(found.googleMapsUri && { mapsUrl: found.googleMapsUri }),
		source: 'Google Places',
		retrievedAt: new Date().toISOString(),
	}
}
