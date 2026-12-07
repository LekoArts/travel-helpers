import type { Point } from './places'
import process from 'node:process'
import { z } from 'zod'
import { DAY_MS, HOUR_MS, httpFailure, LookupError, lookups } from '../cache'
import { distanceKm } from './airports'
import { toLocal, toUtc, zoneAt } from './zones'

/** Transitous is run by volunteers and asks who is calling. */
export function contactAgent(): string {
	return `travel-helpers (personal; ${process.env.TRAVEL_CONTACT?.trim() || 'https://github.com/LekoArts/travel-helpers'})`
}

const SOURCE = 'Transitous (transitous.org), from operators\' published timetables'
/** What is said when the timetables have no way between two points. */
export const NOT_PUBLISHED = 'No published timetable covers that date yet.'
/** What is said for a day already gone that the timetables no longer hold. */
export const PASSED = 'That date has passed, and the published timetables no longer cover it.'
export const NO_CONNECTION = 'No public transport connection was found between these two points.'
/** How many connections one answer holds. */
const MAX_CONNECTIONS = 3

const stopSchema = z.object({
	name: z.string(),
	tz: z.string().optional(),
})
const instant = z.iso.datetime()

/** The fields kept from a Transitous answer, read from a live one on 2026-12-04. */
const planSchema = z.object({
	itineraries: z.array(z.object({
		startTime: instant,
		endTime: instant,
		transfers: z.number().int().min(0),
		legs: z.array(z.object({
			mode: z.string().min(1),
			startTime: instant,
			endTime: instant,
			from: stopSchema,
			to: stopSchema,
			displayName: z.string().optional(),
			routeShortName: z.string().optional(),
			headsign: z.string().optional(),
			agencyName: z.string().optional(),
		})).min(1),
	})),
})

export interface TransitLeg {
	/**
	 * `WALK`, or what runs: `BUS`, `TRAM`, `SUBWAY`, `HIGHSPEED_RAIL` and the like, as Transitous names it
	 * from the operator's feed. South Korea's national feed (KTDB) lists its buses as trams (42 of 42 bus
	 * legs in Seoul on 2026-12-07, its subway right), so a KTDB tram is passed on as a bus.
	 */
	mode: string
	/** The line as it is signed, such as `15E` or `ICE 507`. Null for a walk. */
	line: string | null
	towards: string | null
	operator: string | null
	from: string
	to: string
	/** On the clock of the place it leaves from, `YYYY-MM-DDTHH:MM`. */
	departure: string
	/** On the clock of the place it gets to. */
	arrival: string
}

export interface Connection {
	departure: string
	arrival: string
	/** From leaving to getting there. */
	minutes: number
	/** From the time asked for until leaving; with `arriveBy`, from getting there until the time asked for. */
	waitMinutes: number
	transfers: number
	legs: TransitLeg[]
}

export interface Connections {
	connections: Connection[]
	/** The zone `at` was read in. */
	timezone: string
	source: string
	retrievedAt: string
	/**
	 * Set when the day asked for looked incomplete, or no published timetable
	 * reaches it yet: the connections are then those of this date, the same
	 * weekday this week or next.
	 */
	timetableOf?: string
	/** Set when no published timetable reaches the day asked for yet. */
	notYetPublished?: true
}

export interface ConnectionSearch {
	from: Point
	to: Point
	/** On the clock of the place it starts from, `YYYY-MM-DDTHH:MM`. */
	at: string
	/** True when `at` is the latest arrival, not the earliest departure. */
	arriveBy?: boolean
	/** The zone of `at`. Looked up from the starting position when not given. */
	timezone?: string
}

/** Transitous calls the two ends of the way asked for START and END. */
function named(stop: string): string {
	return stop === 'START'
		? 'the start'
		: stop === 'END'
			? 'the destination'
			: stop
}
const minutesBetween = (from: string, until: string): number => Math.round((Date.parse(until) - Date.parse(from)) / 60_000)

/** Turn a Transitous answer into connections on local clocks. Exported for tests. */
export function toConnections(answer: unknown, { timezone, asked, arriveBy = false, retrievedAt }: { timezone: string, asked: Date, arriveBy?: boolean, retrievedAt: string }): Connections {
	const parsed = planSchema.safeParse(answer)
	if (!parsed.success)
		throw new LookupError('upstream-invalid', 'transitous', 'Transitous gave an answer that cannot be read')
	// A stop's own zone when the answer names one this runtime knows, else the zone asked in.
	const clock = (at: string, zone?: string): string => {
		try {
			return toLocal(at, zone ?? timezone)
		}
		catch {
			return toLocal(at, timezone)
		}
	}
	const connections = parsed.data.itineraries
		.filter(itinerary => itinerary.legs.some(leg => leg.mode !== 'WALK'))
		// The first to get there when leaving at a time, the last to leave when arriving by one.
		.sort((a, b) => arriveBy
			? Date.parse(b.startTime) - Date.parse(a.startTime)
			: Date.parse(a.endTime) - Date.parse(b.endTime))
		.slice(0, MAX_CONNECTIONS)
		.map(({ startTime, endTime, transfers, legs }): Connection => ({
			departure: clock(startTime, legs[0]!.from.tz),
			arrival: clock(endTime, legs.at(-1)!.to.tz),
			minutes: minutesBetween(startTime, endTime),
			waitMinutes: Math.max(0, arriveBy
				? minutesBetween(endTime, asked.toISOString())
				: minutesBetween(asked.toISOString(), startTime)),
			transfers,
			legs: legs.map(leg => ({
				mode: leg.mode === 'TRAM' && leg.agencyName?.trim() === 'KTDB'
					? 'BUS'
					: leg.mode,
				line: leg.mode === 'WALK'
					? null
					: leg.displayName?.trim() || leg.routeShortName?.trim() || null,
				towards: leg.headsign?.trim() || null,
				operator: leg.agencyName?.trim() || null,
				from: named(leg.from.name),
				to: named(leg.to.name),
				departure: clock(leg.startTime, leg.from.tz),
				arrival: clock(leg.endTime, leg.to.tz),
			})),
		}))
	if (connections.length === 0)
		throw new LookupError('unsupported-region', 'transitous', NO_CONNECTION)
	return {
		connections,
		timezone,
		source: SOURCE,
		retrievedAt,
	}
}

/** Past this many days ahead, one operator's timetable may have run out while another's has not. */
const SPOTTY_AFTER_DAYS = 21
/** A way this much longer than the same way in the coming week is taken for lines missing from the timetable. */
const SPOTTY_FACTOR = 1.5

/** `YYYY-MM-DD` plus whole days. */
const plusDays = (date: string, days: number): string => new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10)
const weekday = (date: string): number => new Date(`${date}T00:00:00Z`).getUTCDay()

/**
 * Public transport connections between two positions from published
 * timetables: up to three, the earliest to arrive first (or the latest to
 * leave, with `arriveBy`). Planned times, not live ones. Fails as
 * `unsupported-region` where Transitous has no timetable for the area or the
 * date.
 *
 * Operators publish for different spans: in Lisbon on 2026-12-06 the trains
 * reached February 2027 and the metro and trams did not, so a February way
 * from Rossio to Belém went round by train in 71 minutes, not 30 by tram.
 * So for a day weeks ahead the same weekday and time in the coming week is
 * asked too, and when the far day takes much longer, the coming week's
 * connections are given, marked with `timetableOf`.
 */
export async function findConnections(search: ConnectionSearch): Promise<Connections> {
	const timezone = search.timezone ?? await zoneAt(search.from)
	const date = search.at.slice(0, 10)
	const today = toLocal(new Date(), timezone).slice(0, 10)
	const near = plusDays(today, (weekday(date) - weekday(today) + 7) % 7 || 7)
	const sameDayThisWeek = () => timetable({ ...search, at: `${near}${search.at.slice(10)}`, timezone })
	let asked: Connections
	try {
		asked = await timetable({ ...search, timezone })
	}
	catch (error) {
		if (!(error instanceof LookupError && error.message === NOT_PUBLISHED))
			throw error
		// Out of range is a day gone or a day not out yet: only the second is "not published".
		if (date < today)
			throw new LookupError('unsupported-region', 'transitous', PASSED, { cause: error })
		// Months ahead nothing is published yet. This week's same weekday is the guide, in one request, so nobody sweeps the day for one.
		if (date === today)
			throw error
		return {
			...await sameDayThisWeek(),
			timetableOf: near,
			notYetPublished: true,
		}
	}
	if ((Date.parse(date) - Date.parse(today)) / DAY_MS <= SPOTTY_AFTER_DAYS)
		return asked
	const thisWeek = await sameDayThisWeek().catch(() => undefined)
	const quickest = ({ connections }: Connections): number => Math.min(...connections.map(connection => connection.minutes))
	if (!thisWeek || quickest(asked) <= SPOTTY_FACTOR * quickest(thisWeek))
		return asked
	return { ...thisWeek, timetableOf: near }
}

async function timetable({ from, to, at, arriveBy = false, timezone: zone }: ConnectionSearch & { timezone: string }): Promise<Connections> {
	const time = toUtc(at, zone)
	if (!time)
		throw new Error(`"${at}" is not a date and time in ${zone}`)
	// Four decimals are about ten metres, and make the same places hit the same stored answer.
	const place = (point: Point): string => `${point.lat.toFixed(4)},${point.lon.toFixed(4)}`
	const url = new URL('https://api.transitous.org/api/v5/plan')
	url.searchParams.set('fromPlace', place(from))
	url.searchParams.set('toPlace', place(to))
	url.searchParams.set('time', time.toISOString())
	if (arriveBy)
		url.searchParams.set('arriveBy', 'true')
	return lookups.cached('transitous', url.search, 6 * HOUR_MS, async () => {
		const res = await fetch(url, {
			headers: {
				'User-Agent': contactAgent(),
			},
			signal: AbortSignal.timeout(20_000),
		})
		const answer: unknown = await res.json().catch(() => undefined)
		if (!res.ok) {
			const said = z.object({
				error: z.string(),
			}).safeParse(answer)
			// A date before or after the timetables it has loaded.
			if (res.status === 400 && said.success && /outside of loaded timetable/i.test(said.data.error))
				throw new LookupError('unsupported-region', 'transitous', NOT_PUBLISHED)
			throw httpFailure('transitous', res.status, `Transitous request failed (${res.status})`)
		}
		// Checked before it replaces a stored answer.
		return toConnections(answer, {
			timezone: zone,
			asked: time,
			arriveBy,
			retrievedAt: new Date().toISOString(),
		})
	})
}

/** How far from a point a station is still taken for the point's own. */
const STATION_KM = 3
/** The stops of an area, read from a live answer on 2026-12-04. */
const stopsSchema = z.array(z.object({
	name: z.string().min(1),
	lat: z.number().min(-90).max(90),
	lon: z.number().min(-180).max(180),
	modes: z.array(z.string()).optional(),
}))
// Not trams: some feeds label buses as trams, and a bus stop is no station.
const onRails = (mode: string): boolean => /RAIL|SUBWAY|SUBURBAN|METRO|LONG_DISTANCE/.test(mode)

export interface Station extends Point {
	name: string
	/** From the point asked about, as the crow flies. */
	km: number
}

/** The nearest of an area's stops where trains or a metro call. Exported for tests. */
export function toStation(answer: unknown, point: Point): Station | undefined {
	const parsed = stopsSchema.safeParse(answer)
	if (!parsed.success)
		throw new LookupError('upstream-invalid', 'transitous', 'Transitous gave a list of stops that cannot be read')
	return parsed.data
		.filter(stop => stop.modes?.some(onRails))
		.map(({ name, lat, lon }) => ({
			name,
			lat,
			lon,
			km: Number(distanceKm(point, { lat, lon }).toFixed(1)),
		}))
		.filter(stop => stop.km <= STATION_KM)
		.sort((a, b) => a.km - b.km)[0]
}

/**
 * The nearest train or metro station within three kilometres of a point, for
 * a point the map put where nobody boards: an airport's airfield, a hotel
 * named after it. Nothing when there is none.
 */
export async function stationNear(point: Point): Promise<Station | undefined> {
	const lat = STATION_KM / 111
	const lon = STATION_KM / (111 * Math.cos(point.lat * Math.PI / 180))
	const corner = (sign: 1 | -1): string => `${(point.lat + sign * lat).toFixed(3)},${(point.lon + sign * lon).toFixed(3)}`
	const url = new URL('https://api.transitous.org/api/v1/map/stops')
	url.searchParams.set('min', corner(-1))
	url.searchParams.set('max', corner(1))
	const { station } = await lookups.cached('transitous', `stops${url.search}`, 7 * DAY_MS, async () => {
		const res = await fetch(url, {
			headers: {
				'User-Agent': contactAgent(),
			},
			signal: AbortSignal.timeout(20_000),
		})
		if (!res.ok)
			throw httpFailure('transitous', res.status, `Transitous request failed (${res.status})`)
		// Checked, and cut down to the one stop, before it is stored.
		return { station: toStation(await res.json().catch(() => undefined), point) ?? null }
	})
	return station ?? undefined
}

/**
 * The first connection to get there when leaving at a local time, as a day
 * plan needs it: the minutes from that time until arriving, the wait
 * included, and the connection in words. Nothing when no timetable has one.
 */
export async function connectionFor(way: { from: Point, to: Point, at: string }): Promise<{ minutes: number, via: string } | undefined> {
	const { connections, timetableOf, notYetPublished } = await findConnections(way)
	const first = connections[0]
	if (!first)
		return undefined
	const lines = first.legs.filter(leg => leg.mode !== 'WALK').map(leg => leg.line ?? leg.mode.toLowerCase())
	const borrowed = timetableOf
		? `, as on ${timetableOf}: ${notYetPublished ? 'the day\'s timetable is not published yet' : 'the day\'s own timetable looked incomplete'}`
		: ''
	return {
		minutes: first.waitMinutes + first.minutes,
		via: `${first.departure.slice(11)} to ${first.arrival.slice(11)} on ${lines.join(', then ')}${borrowed}`,
	}
}
