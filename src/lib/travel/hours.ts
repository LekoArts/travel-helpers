import type { Point } from './places'
import process from 'node:process'
import OpeningHours from 'opening_hours'
import { z } from 'zod'
import { DAY_MS, httpFailure, LookupError, lookups } from '../cache'
import { isNamed, namesIn } from './names'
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

const nominatimSchema = z.array(z.object({
	name: z.string().optional().catch(undefined),
	extratags: z.record(z.string(), z.unknown()).nullish().catch(undefined),
	namedetails: z.record(z.string(), z.unknown()).nullish().catch(undefined),
}))

interface Mapped { names: string[], openingHours: string }

/** The named places with opening hours in a Nominatim answer. Exported for tests. */
export function fromNominatim(data: unknown): Mapped[] {
	const parsed = nominatimSchema.safeParse(data)
	if (!parsed.success)
		throw new LookupError('upstream-invalid', 'nominatim', 'Nominatim gave an answer that cannot be read')
	return parsed.data.flatMap(({ name, extratags, namedetails }) => {
		const openingHours = extratags?.opening_hours
		const names = [
			...new Set([
				name,
				...Object.values(namedetails ?? {}),
			].flatMap(known => typeof known === 'string'
				? known.split(';')
				: [])),
		]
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

/** Half the side of the box a stop's place is looked for in, in degrees: some 300 m. */
const REACH_DEG = 0.003
/** Nominatim's public server asks for one request a second at most. Tests set the wait to nothing. */
export const pace = { apartMs: 1100 }
let last = Promise.resolve()
function inTurn<T>(ask: () => Promise<T>): Promise<T> {
	const answer = last.then(ask)
	last = answer.then(() => undefined, () => undefined).then(() => new Promise(resolve => setTimeout(resolve, pace.apartMs)))
	return answer
}

/**
 * The opening hours OpenStreetMap has for a named place at a position, as
 * its `opening_hours` text, asked of Nominatim, the map's own search. Nothing
 * when the map has no place of that name there or no hours for it: a
 * neighbour's hours are never taken instead. A stop written "English (Local)"
 * is asked for by the name before the brackets, then by the one inside.
 */
export async function hoursNear({ name, lat, lon }: Point & { name: string }): Promise<string | undefined> {
	const box = [
		lon - REACH_DEG,
		lat + REACH_DEG,
		lon + REACH_DEG,
		lat - REACH_DEG,
	].map(side => side.toFixed(4)).join(',')
	const asked = [
		...new Set(namesIn(name).slice(1).map(written => written.replace(/\s+/g, ' ').trim()).filter(Boolean)),
	]
	for (const written of asked) {
		const mapped = await lookups.cached('nominatim', `hours:${written.toLowerCase()}@${box}`, 7 * DAY_MS, () => inTurn(async () => {
			const res = await fetch(`https://nominatim.openstreetmap.org/search?${new URLSearchParams({
				q: written,
				format: 'jsonv2',
				extratags: '1',
				namedetails: '1',
				limit: '10',
				bounded: '1',
				viewbox: box,
			})}`, {
				headers: { 'User-Agent': USER_AGENT },
				signal: AbortSignal.timeout(15_000),
			})
			if (!res.ok)
				throw httpFailure('nominatim', res.status, `Nominatim request failed (${res.status})`)
			return fromNominatim(await res.json().catch(() => undefined))
		}))
		const found = mapped.find(place => place.names.some(known => isNamed(name, known)))?.openingHours
		if (found)
			return found
	}
	return undefined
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
