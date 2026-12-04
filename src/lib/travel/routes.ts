import type { Point } from './places'
import process from 'node:process'
import { z } from 'zod'
import { DAY_MS, httpFailure, LookupError, lookups } from '../cache'
import { USER_AGENT, worthAskingElsewhere } from './places'

/** How someone moves. There is no public transport here: OpenRouteService does not know timetables. */
export const TRAVEL_MODES = {
	walk: 'foot-walking',
	hike: 'foot-hiking',
	cycle: 'cycling-regular',
	drive: 'driving-car',
} as const

export type TravelMode = keyof typeof TRAVEL_MODES

/** Times and distances between every pair of points, in the order the points were given. */
export interface TravelTimes {
	mode: TravelMode
	/** `minutes[from][to]`. Null where no way was found. */
	minutes: (number | null)[][]
	/** `km[from][to]`. Null where no way was found. */
	km: (number | null)[][]
	source: string
	retrievedAt: string
}

/** The free plan allows 3,500 pairs in one request. */
export const MAX_POINTS = 25
const SOURCE = 'OpenRouteService on OpenStreetMap data'

const cells = z.array(z.array(z.number().nullable()))
/** What is read from an OpenRouteService answer. Checked before an answer is stored. */
export const matrixSchema = z.object({ durations: cells, distances: cells })

/**
 * Turn an OpenRouteService matrix, in seconds and metres, into minutes and
 * kilometres. With `points`, the matrix has to be that many rows and columns.
 */
export function toTravelTimes(mode: TravelMode, answer: unknown, retrievedAt: string, points?: number): TravelTimes {
	const matrix = matrixSchema.safeParse(answer)
	const square = (rows: (number | null)[][]): boolean => points === undefined || (rows.length === points && rows.every(row => row.length === points))
	if (!matrix.success || !square(matrix.data.durations) || !square(matrix.data.distances))
		throw new LookupError('upstream-invalid', 'ors-matrix', 'OpenRouteService gave no usable travel times')
	return {
		mode,
		minutes: matrix.data.durations.map(row => row.map(seconds => seconds == null
			? null
			: Math.round(seconds / 60))),
		km: matrix.data.distances.map(row => row.map(metres => metres == null
			? null
			: Math.round(metres / 100) / 10)),
		source: SOURCE,
		retrievedAt,
	}
}

/** How Valhalla calls each way of moving. It has no profile for hiking, so that is measured as walking. */
const VALHALLA_COSTING: Record<TravelMode, string> = {
	walk: 'pedestrian',
	hike: 'pedestrian',
	cycle: 'bicycle',
	drive: 'auto',
}

/** What is read from a Valhalla answer: seconds and kilometres for each pair, null where no way was found. */
export const valhallaSchema = z.object({
	sources_to_targets: z.array(z.array(z.object({
		time: z.number().nullable(),
		distance: z.number().nullable(),
	}))),
})

/** Turn a Valhalla matrix, in seconds and kilometres, into minutes and kilometres. It has to be `points` rows and columns. */
export function fromValhalla(mode: TravelMode, answer: unknown, retrievedAt: string, points: number): TravelTimes {
	const matrix = valhallaSchema.safeParse(answer)
	if (!matrix.success || matrix.data.sources_to_targets.length !== points || matrix.data.sources_to_targets.some(row => row.length !== points))
		throw new LookupError('upstream-invalid', 'valhalla', 'Valhalla gave no usable travel times')
	return {
		mode,
		minutes: matrix.data.sources_to_targets.map(row => row.map(({ time }) => time == null
			? null
			: Math.round(time / 60))),
		km: matrix.data.sources_to_targets.map(row => row.map(({ distance }) => distance == null
			? null
			: Math.round(distance * 10) / 10)),
		source: 'Valhalla (FOSSGIS) on OpenStreetMap data',
		retrievedAt,
	}
}

/** The second source for travel times: the FOSSGIS community's Valhalla server, asked without a key. */
async function valhallaTimes(locations: number[][], mode: TravelMode, key: string): Promise<TravelTimes> {
	const points = locations.map(([lon, lat]) => ({ lat, lon }))
	return lookups.cached('valhalla', key, 30 * DAY_MS, async () => {
		const res = await fetch('https://valhalla1.openstreetmap.de/sources_to_targets', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json', 'User-Agent': USER_AGENT },
			body: JSON.stringify({
				sources: points,
				targets: points,
				costing: VALHALLA_COSTING[mode],
				units: 'kilometers',
			}),
			signal: AbortSignal.timeout(20_000),
		})
		if (!res.ok)
			throw httpFailure('valhalla', res.status, `Valhalla request failed (${res.status})`)
		return fromValhalla(mode, await res.json().catch(() => undefined), new Date().toISOString(), points.length)
	})
}

/**
 * How long it takes between every pair of the given points on foot, by bike
 * or by car, on the road network without traffic.
 */
export async function travelTimes(points: Point[], mode: TravelMode): Promise<TravelTimes> {
	if (points.length < 2 || points.length > MAX_POINTS)
		throw new Error(`Travel times need between 2 and ${MAX_POINTS} places`)
	const apiKey = process.env.ORS_API_KEY
	if (!apiKey)
		throw new LookupError('not-configured', 'ors-matrix', 'ORS_API_KEY is not set')
	// Five decimals are about a metre, and make the same places hit the same stored answer.
	const locations = points.map(point => [
		Number(point.lon.toFixed(5)),
		Number(point.lat.toFixed(5)),
	])
	const key = `${mode}:${JSON.stringify(locations)}`
	try {
		return await lookups.cached('ors-matrix', key, 30 * DAY_MS, async () => {
			const res = await fetch(`https://api.heigit.org/openrouteservice/v2/matrix/${TRAVEL_MODES[mode]}`, {
				method: 'POST',
				headers: { 'Authorization': apiKey, 'Content-Type': 'application/json' },
				body: JSON.stringify({
					locations,
					metrics: ['duration', 'distance'],
				}),
				signal: AbortSignal.timeout(20_000),
			})
			const answer: unknown = await res.json().catch(() => undefined)
			if (!res.ok) {
				const said = z.object({
					error: z.object({
						message: z.string(),
					}),
				}).safeParse(answer)
				throw httpFailure('ors-matrix', res.status, `OpenRouteService request failed (${res.status})${said.success
					? `: ${said.data.error.message}`
					: ''}`)
			}
			// Checked before it replaces a stored answer.
			return toTravelTimes(mode, answer, new Date().toISOString(), locations.length)
		})
	}
	catch (error) {
		if (!worthAskingElsewhere(error))
			throw error
		// When the second source fails too, the first failure is the one to report.
		return valhallaTimes(locations, mode, key).catch(() => {
			throw error
		})
	}
}
