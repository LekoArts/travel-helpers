import type { Point } from './places'
import process from 'node:process'
import OpeningHours from 'opening_hours'
import { z } from 'zod'
import { DAY_MS, httpFailure, LookupError, lookups } from '../cache'
import { googleHours } from './place-details'
import { USER_AGENT } from './places'

export type OpenState = 'open' | 'closed' | 'unknown'

export interface Span {
	/** The place's own clock, `YYYY-MM-DDTHH:MM`. */
	from: string
	until: string
	/** Two letters, such as `PT`. Needed for hours that name public holidays. */
	countryCode?: string
}

/** The clock time as a `Date` whose own fields read the same: the parser reads a date's fields, not an instant. */
function wallClock(local: string): Date | undefined {
	const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(local)
	if (!match)
		return undefined
	const [year, month, day, hour, minute] = match.slice(1).map(Number)
	const at = new Date(year!, month! - 1, day!, hour!, minute!)
	return at.getDate() === day && at.getHours() === hour
		? at
		: undefined
}

/**
 * Whether a place is open for the whole of a time span, going by its
 * OpenStreetMap `opening_hours` text. `closed` when it is shut for any part
 * of the span. `unknown` whenever the text does not settle it: empty or
 * unreadable text, hours "by appointment", hours that follow the sun, and
 * public-holiday rules for a country that is not given or not known.
 */
export function openAt(text: string | null | undefined, { from, until, countryCode }: Span): OpenState {
	const start = wallClock(from)
	const end = wallClock(until)
	if (!text?.trim() || !start || !end || end < start)
		return 'unknown'
	// The sun's times would be worked out for the server's zone, not the place's.
	if (/sunrise|sunset|dawn|dusk/i.test(text))
		return 'unknown'
	if (/\b(?:PH|SH)\b/.test(text) && !countryCode)
		return 'unknown'
	try {
		const hours = new OpeningHours(text, countryCode
			? {
					address: {
						country_code: countryCode.toLowerCase(),
					},
				}
			: null)
		let unsure = false
		for (let at = start, changes = 0; changes < 100; changes++) {
			if (hours.getUnknown(at))
				unsure = true
			else if (!hours.getState(at))
				return 'closed'
			const next = hours.getNextChange(at, end)
			if (!next || next >= end) {
				return unsure
					? 'unknown'
					: 'open'
			}
			at = next
		}
		return 'unknown'
	}
	catch {
		return 'unknown'
	}
}

const overpassSchema = z.object({
	elements: z.array(z.object({
		tags: z.record(z.string(), z.unknown()).optional(),
	})),
})

interface Mapped { names: string[], openingHours: string }

const NAME_TAGS = [
	'name',
	'name:en',
	'int_name',
	'official_name',
	'alt_name',
	'short_name',
]
const plain = (name: string): string => name.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()

/**
 * The same place by name: equal once accents, case and punctuation are gone,
 * or one name holding the other whole. A single word inside a longer name is
 * not enough: "Museu" is not "Museu Nacional do Azulejo".
 */
function sameName(a: string, b: string): boolean {
	const [x, y] = [
		plain(a),
		plain(b),
	]
	if (!x || !y)
		return false
	if (x === y)
		return true
	const [short, long] = x.length < y.length
		? [x, y]
		: [y, x]
	return short.length >= 5 && short.includes(' ') && ` ${long} `.includes(` ${short} `)
}

/** What the map has with opening hours within 80 m of a point. Exported for tests. */
export function fromOverpass(data: unknown): Mapped[] {
	const parsed = overpassSchema.safeParse(data)
	if (!parsed.success)
		throw new LookupError('upstream-invalid', 'overpass', 'Overpass gave an answer that cannot be read')
	return parsed.data.elements.flatMap(({ tags = {} }) => {
		const openingHours = tags.opening_hours
		const names = NAME_TAGS.flatMap(tag => typeof tags[tag] === 'string'
			? (tags[tag] as string).split(';')
			: [])
		return typeof openingHours === 'string' && openingHours.trim() && names.length > 0
			? [
					{
						names,
						openingHours: openingHours.trim(),
					},
				]
			: []
	})
}

/**
 * The opening hours OpenStreetMap has for a named place at a position, as
 * its `opening_hours` text. Nothing when the map has no such place there or
 * no hours for it: a neighbour's hours are never taken instead.
 */
export async function hoursNear({ name, lat, lon }: Point & { name: string }): Promise<string | undefined> {
	const at = `${lat.toFixed(4)},${lon.toFixed(4)}`
	const mapped = await lookups.cached('overpass', `hours:${at}`, 7 * DAY_MS, async () => {
		const res = await fetch('https://overpass-api.de/api/interpreter', {
			method: 'POST',
			headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': USER_AGENT },
			body: new URLSearchParams({ data: `[out:json][timeout:10];nwr(around:80,${at})[opening_hours];out tags 40;` }),
			signal: AbortSignal.timeout(15_000),
		})
		if (!res.ok)
			throw httpFailure('overpass', res.status, `Overpass request failed (${res.status})`)
		return fromOverpass(await res.json().catch(() => undefined))
	})
	return mapped.find(place => place.names.some(known => sameName(known, name)))?.openingHours
}

/**
 * The hours of a stop for the check of a day plan. With a Google key, a stop
 * that has none is asked for at Google first: the answer judges the stop and
 * is not kept. Without a key, or when Google has nothing or cannot be asked,
 * the map is asked. Setting the map beside a stop's own page is the map's job alone.
 */
export async function stopHours(stop: Point & { name: string }, why: 'missing' | 'compare'): Promise<string | { text: string, by: string } | undefined> {
	if (why === 'missing' && process.env.GOOGLE_MAPS_API_KEY) {
		const text = await googleHours(stop).catch(() => undefined)
		if (text)
			return { text, by: 'Google Maps' }
	}
	return hoursNear(stop)
}
