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
			periods: z.array(z.object({
				open: clockSchema,
				close: clockSchema.optional(),
			})).optional(),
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
	/** The same hours in OpenStreetMap's syntax, for code to judge a time by. */
	openingHours?: string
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
const remembered = new Map<string, { at: number, hours: string | undefined }>()

/**
 * A place's hours from Google, in OpenStreetMap's syntax, for the check of a
 * day plan. A plan is checked twice, before and after its repair, and asks
 * for the same stops both times: the answer is remembered in this process for
 * as long as a plan may run, and written nowhere.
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
	const hours = (await placeDetails({
		name,
		near: { lat, lon },
	}))?.openingHours
	remembered.set(key, { at: now, hours })
	return hours
}
