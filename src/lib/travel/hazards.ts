import type { Point } from './places'
import { z } from 'zod'
import { HOUR_MS, httpFailure, LookupError, lookups } from '../cache'
import { distanceKm } from './airports'
import { USER_AGENT } from './places'

const GDACS_KINDS = {
	EQ: 'earthquake',
	TC: 'cyclone',
	FL: 'flood',
	VO: 'volcano',
	WF: 'wildfire',
} as const

export type HazardKind = typeof GDACS_KINDS[keyof typeof GDACS_KINDS]
export type HazardSource = 'gdacs' | 'usgs'

export interface Hazard {
	/** Stable per event and source, for example `gdacs:TC:1001346` or `usgs:us6000udef`. */
	id: string
	kind: HazardKind
	/** GDACS's alert level for the whole event, by its likely toll on people. Absent when only USGS knows the event. */
	level?: 'orange' | 'red'
	/** For an earthquake. */
	magnitude?: number
	name: string
	/** The countries GDACS names, or USGS's "83 km ESE of Hengchun, Taiwan". */
	place: string
	/** When it began, UTC. */
	date: string
	/** When it ended or was last seen, UTC. Absent for a single moment. */
	until?: string
	/** From the place asked about to the event's centre. A cyclone or a flood reaches far from its centre. */
	distanceKm: number
	url: string
	source: string
	/** The other source's id for the same earthquake, when both know it. */
	also?: string[]
}

export interface Hazards {
	events: Hazard[]
	/** The sources that could not be asked. Their events are unknown, not absent. */
	missing: HazardSource[]
	retrievedAt: string
}

/** `2026-12-03T06:00:00`, which GDACS means in UTC. */
const gdacsTime = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/)
const position = z.tuple([
	z.number().min(-180).max(180),
	z.number().min(-90).max(90),
]).rest(z.number())

const gdacsEvent = z.object({
	geometry: z.object({
		type: z.literal('Point'),
		coordinates: position,
	}),
	properties: z.object({
		eventtype: z.enum(['EQ', 'TC', 'FL', 'VO', 'WF']),
		eventid: z.number().int(),
		name: z.string().min(1).max(300),
		country: z.string().max(300),
		alertlevel: z.enum(['Orange', 'Red']),
		fromdate: gdacsTime,
		todate: gdacsTime,
		url: z.object({
			report: z.string().startsWith('https://www.gdacs.org/'),
		}),
		severitydata: z.object({
			severity: z.number(),
		}).optional(),
	}),
})
export const gdacsSchema = z.object({
	features: z.array(z.unknown()),
})

const usgsEvent = z.object({
	id: z.string().regex(/^[\w.-]{1,40}$/),
	geometry: z.object({
		type: z.literal('Point'),
		coordinates: position,
	}),
	properties: z.object({
		mag: z.number(),
		place: z.string().max(300).nullable(),
		time: z.number().int(),
		url: z.string().startsWith('https://earthquake.usgs.gov/'),
	}),
})
export const usgsSchema = z.object({
	features: z.array(z.unknown()),
})

type Located = Omit<Hazard, 'distanceKm'> & Point

const clean = (text: string) => text.replace(/\s+/g, ' ').replace(/(?:, )+/g, ', ').replace(/^[, ]+|[, ]+$/g, '')

/** One list entry in our shape, or nothing when it cannot be read. */
function each<T>(features: unknown[], schema: z.ZodType<T>, provider: string, to: (event: T) => Located): Located[] {
	const read = features.flatMap((feature) => {
		const parsed = schema.safeParse(feature)
		return parsed.success
			? [
					to(parsed.data),
				]
			: []
	})
	// A few odd entries are dropped. A list where nothing can be read means the shape changed.
	if (features.length > 0 && read.length === 0)
		throw new LookupError('upstream-invalid', provider, `${provider} gave a list of events that cannot be read`)
	return read
}

export function fromGdacs(answer: z.infer<typeof gdacsSchema>): Located[] {
	return each(answer.features, gdacsEvent, 'gdacs', ({ geometry, properties: p }) => ({
		id: `gdacs:${p.eventtype}:${p.eventid}`,
		kind: GDACS_KINDS[p.eventtype],
		level: p.alertlevel === 'Red'
			? 'red'
			: 'orange',
		...(p.eventtype === 'EQ' && p.severitydata && { magnitude: p.severitydata.severity }),
		name: clean(p.name),
		place: clean(p.country),
		date: `${p.fromdate}Z`,
		...(p.todate !== p.fromdate && { until: `${p.todate}Z` }),
		lon: geometry.coordinates[0],
		lat: geometry.coordinates[1],
		url: p.url.report,
		source: 'GDACS',
	}))
}

export function fromUsgs(answer: z.infer<typeof usgsSchema>): Located[] {
	return each(answer.features, usgsEvent, 'usgs', ({ id, geometry, properties: p }) => ({
		id: `usgs:${id}`,
		kind: 'earthquake',
		magnitude: p.mag,
		name: `Magnitude ${p.mag} earthquake`,
		place: clean(p.place ?? ''),
		date: new Date(p.time).toISOString(),
		lon: geometry.coordinates[0],
		lat: geometry.coordinates[1],
		url: p.url,
		source: 'USGS',
	}))
}

const day = (time: number) => new Date(time).toISOString().slice(0, 10)

/** Every orange and red event in the world since a day. One answer serves every place asked about. */
async function gdacs(since: string, until: string): Promise<Located[]> {
	const url = new URL('https://www.gdacs.org/gdacsapi/api/events/geteventlist/SEARCH')
	url.searchParams.set('fromDate', since)
	url.searchParams.set('toDate', until)
	url.searchParams.set('alertlevel', 'orange;red')
	// No droughts: one covers half a continent, and its centre says nothing about a place.
	url.searchParams.set('eventlist', Object.keys(GDACS_KINDS).join(';'))
	return lookups.cached('gdacs', url.toString(), HOUR_MS, async () => {
		const res = await fetch(url, {
			headers: { 'User-Agent': USER_AGENT },
			signal: AbortSignal.timeout(30_000),
		})
		// GDACS answers "nothing found" with no content.
		if (res.status === 204)
			return []
		if (!res.ok)
			throw httpFailure('gdacs', res.status, `GDACS request failed (${res.status})`)
		const parsed = gdacsSchema.safeParse(await res.json().catch(() => undefined))
		if (!parsed.success)
			throw new LookupError('upstream-invalid', 'gdacs', 'GDACS gave an answer that cannot be read')
		return fromGdacs(parsed.data)
	})
}

/** Earthquakes from magnitude 4.5 around a place. Below that, nobody changes a trip. */
async function usgs({ lat, lon }: Point, withinKm: number, since: string): Promise<Located[]> {
	const url = new URL('https://earthquake.usgs.gov/fdsnws/event/1/query')
	url.searchParams.set('format', 'geojson')
	url.searchParams.set('latitude', lat.toFixed(2))
	url.searchParams.set('longitude', lon.toFixed(2))
	url.searchParams.set('maxradiuskm', String(withinKm))
	url.searchParams.set('starttime', since)
	url.searchParams.set('minmagnitude', '4.5')
	url.searchParams.set('orderby', 'time')
	url.searchParams.set('limit', '50')
	return lookups.cached('usgs', url.toString(), HOUR_MS, async () => {
		const res = await fetch(url, {
			headers: { 'User-Agent': USER_AGENT },
			signal: AbortSignal.timeout(20_000),
		})
		if (!res.ok)
			throw httpFailure('usgs', res.status, `USGS request failed (${res.status})`)
		const parsed = usgsSchema.safeParse(await res.json().catch(() => undefined))
		if (!parsed.success)
			throw new LookupError('upstream-invalid', 'usgs', 'USGS gave an answer that cannot be read')
		return fromUsgs(parsed.data)
	})
}

/** The same earthquake, told by both: within 100 km and two minutes of each other. */
function sameQuake(a: Located, b: Located): boolean {
	return a.kind === 'earthquake' && b.kind === 'earthquake'
		&& Math.abs(Date.parse(a.date) - Date.parse(b.date)) <= 120_000
		&& distanceKm(a, b) <= 100
}

/**
 * Natural hazards near a place in the last days: GDACS's orange and red alerts
 * (earthquakes, cyclones, floods, volcanoes, wildfires) and USGS's earthquakes
 * from magnitude 4.5. Nearest first. An earthquake both know is listed once,
 * as USGS's with GDACS's level.
 *
 * One source failing leaves the other's answer, with the failed one named in
 * `missing`. Both failing throws.
 */
export async function hazardsNear({ lat, lon, withinKm, sinceDays }: Point & { withinKm: number, sinceDays: number }, now = Date.now()): Promise<Hazards> {
	const since = day(now - sinceDays * 24 * HOUR_MS)
	const [alerts, quakes] = await Promise.allSettled([
		gdacs(since, day(now)),
		usgs({ lat, lon }, withinKm, since),
	])
	if (alerts.status === 'rejected' && quakes.status === 'rejected')
		throw alerts.reason

	const fromUsgsList = quakes.status === 'fulfilled'
		? quakes.value
		: []
	const merged = fromUsgsList.map(quake => ({ ...quake }))
	for (const alert of alerts.status === 'fulfilled'
		? alerts.value
		: []) {
		const twin = merged.find(quake => quake.source === 'USGS' && sameQuake(quake, alert))
		if (twin) {
			twin.level = alert.level
			twin.also = [alert.id]
		}
		else {
			merged.push(alert)
		}
	}

	const events = merged
		.map(({ lat: eventLat, lon: eventLon, ...event }) => ({
			...event,
			distanceKm: Math.round(distanceKm({ lat, lon }, { lat: eventLat, lon: eventLon })),
		}))
		.filter(event => event.distanceKm <= withinKm)
		.sort((a, b) => a.distanceKm - b.distanceKm || b.date.localeCompare(a.date))

	const missing: HazardSource[] = []
	if (alerts.status === 'rejected')
		missing.push('gdacs')
	if (quakes.status === 'rejected')
		missing.push('usgs')
	return {
		events,
		missing,
		retrievedAt: new Date(now).toISOString(),
	}
}
