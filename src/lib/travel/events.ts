import type { Point } from './places'
import process from 'node:process'
import { z } from 'zod'
import { HOUR_MS, httpFailure, LookupError, lookups } from '../cache'

/** The most events one answer holds. */
const MAX_EVENTS = 50

/**
 * The fields read from one event of a Ticketmaster Discovery answer, as
 * Ticketmaster documents them. Not read live: no key on 2026-12-04. An event
 * without a name, a page or a local date (some are "date to be announced")
 * is left out; a field that is optional and odd is dropped on its own.
 */
const eventSchema = z.object({
	name: z.string().min(1),
	url: z.url(),
	dates: z.object({
		start: z.object({
			localDate: z.iso.date(),
			localTime: z.string().regex(/^\d{2}:\d{2}/).optional().catch(undefined),
		}),
		status: z.object({
			code: z.string(),
		}).optional().catch(undefined),
	}),
	classifications: z.array(z.object({
		segment: z.object({
			name: z.string(),
		}).optional().catch(undefined),
		genre: z.object({
			name: z.string(),
		}).optional().catch(undefined),
	})).optional().catch(undefined),
	priceRanges: z.array(z.object({
		currency: z.string(),
		min: z.number(),
		max: z.number(),
	})).optional().catch(undefined),
	_embedded: z.object({
		venues: z.array(z.object({
			name: z.string().optional().catch(undefined),
			city: z.object({
				name: z.string(),
			}).optional().catch(undefined),
		})).optional().catch(undefined),
	}).optional().catch(undefined),
})

/** A Discovery answer. `page` is always there; `_embedded` is missing when nothing was found. */
export const eventsSchema = z.object({
	_embedded: z.object({
		events: z.array(z.unknown()),
	}).optional(),
	page: z.object({
		totalElements: z.number(),
	}),
})

export interface FoundEvent {
	name: string
	/** The day on the venue's own clock. */
	date: string
	/** `HH:MM` on the venue's own clock, when Ticketmaster has it. */
	time?: string
	venue?: string
	city?: string
	/** What it is, such as "Music, Rock". */
	kind?: string
	/** Face-value range as Ticketmaster lists it. Missing for most events outside North America. */
	price?: { min: number, max: number, currency: string }
	/** Ticketmaster's word: onsale, offsale, cancelled, postponed, rescheduled. */
	status?: string
	url: string
}

export interface Events {
	events: FoundEvent[]
	source: string
	retrievedAt: string
}

export interface EventSearch extends Point {
	radiusKm: number
	/** First and last day, `YYYY-MM-DD`, on the place's own clock. */
	from: string
	until: string
	keyword?: string
}

/** Ticketmaster names what it cannot classify "Undefined". */
function named(name: string | undefined) {
	return name && name !== 'Undefined'
		? name
		: undefined
}

/** The events of an answer that fall on the days asked for, earliest first. */
export function toEvents(answer: z.infer<typeof eventsSchema>, { from, until }: { from: string, until: string }): FoundEvent[] {
	const events: FoundEvent[] = []
	for (const entry of answer._embedded?.events ?? []) {
		const parsed = eventSchema.safeParse(entry)
		if (!parsed.success)
			continue
		const { name, url, dates, classifications, priceRanges, _embedded } = parsed.data
		const date = dates.start.localDate
		if (date < from || date > until)
			continue
		const venue = _embedded?.venues?.[0]
		const kind = [
			named(classifications?.[0]?.segment?.name),
			named(classifications?.[0]?.genre?.name),
		].filter(Boolean).join(', ')
		const price = priceRanges?.[0]
		events.push({
			name,
			date,
			...(dates.start.localTime && {
				time: dates.start.localTime.slice(0, 5),
			}),
			...(venue?.name && { venue: venue.name }),
			...(venue?.city && { city: venue.city.name }),
			...(kind && { kind }),
			...(price && {
				price: { min: price.min, max: price.max, currency: price.currency },
			}),
			...(dates.status && { status: dates.status.code }),
			url,
		})
	}
	return events
		.sort((a, b) => `${a.date} ${a.time ?? ''}`.localeCompare(`${b.date} ${b.time ?? ''}`))
		.slice(0, MAX_EVENTS)
}

/** The key, or the error that says the lookup is not set up. A tool asks this before it looks a place up for nothing. */
export function eventsKey(): string {
	const apiKey = process.env.TICKETMASTER_API_KEY
	if (!apiKey)
		throw new LookupError('not-configured', 'ticketmaster', 'TICKETMASTER_API_KEY is not set')
	return apiKey
}

/** Noon UTC on the day so many days from a date: wide enough for any time zone, narrowed again by the local date. */
function noonUtc(date: string, days: number): string {
	const day = new Date(`${date}T12:00:00Z`)
	day.setUTCDate(day.getUTCDate() + days)
	return day.toISOString().replace('.000Z', 'Z')
}

/**
 * Events with tickets at Ticketmaster around a point on the days of a trip:
 * concerts, sports, theatre. Needs `TICKETMASTER_API_KEY`. It knows only
 * what Ticketmaster sells, which is much in North America and parts of
 * Europe and little elsewhere: an empty answer does not mean nothing is on.
 */
export async function findEvents({ lat, lon, radiusKm, from, until, keyword }: EventSearch): Promise<Events> {
	const apiKey = eventsKey()
	const question = {
		latlong: `${lat.toFixed(2)},${lon.toFixed(2)}`,
		radius: String(Math.round(radiusKm)),
		unit: 'km',
		startDateTime: noonUtc(from, -1),
		endDateTime: noonUtc(until, 1),
		...(keyword?.trim() && {
			keyword: keyword.trim().toLowerCase(),
		}),
		size: '100',
		sort: 'date,asc',
	}
	// The key is not part of what the answer is stored under.
	return lookups.cached('ticketmaster', new URLSearchParams(question).toString(), 6 * HOUR_MS, async () => {
		const url = new URL('https://app.ticketmaster.com/discovery/v2/events.json')
		url.search = new URLSearchParams({ ...question, apikey: apiKey }).toString()
		const res = await fetch(url, {
			signal: AbortSignal.timeout(15_000),
		})
		if (!res.ok)
			throw httpFailure('ticketmaster', res.status, `Ticketmaster request failed (${res.status})`)
		// Checked before it is stored. Only the fields above are kept.
		const body = eventsSchema.safeParse(await res.json().catch(() => undefined))
		if (!body.success)
			throw new LookupError('upstream-invalid', 'ticketmaster', 'Ticketmaster gave an answer that cannot be read')
		return {
			events: toEvents(body.data, { from, until }),
			source: 'Ticketmaster',
			retrievedAt: new Date().toISOString(),
		}
	})
}
