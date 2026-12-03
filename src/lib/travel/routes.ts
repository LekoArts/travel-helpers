import type { Point } from './places'
import process from 'node:process'
import { DAY_MS, lookups } from '../cache'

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

interface OrsMatrix {
	durations?: (number | null)[][]
	distances?: (number | null)[][]
	error?: { message?: string }
}

/** Turn an OpenRouteService matrix, in seconds and metres, into minutes and kilometres. */
export function toTravelTimes(mode: TravelMode, matrix: OrsMatrix, retrievedAt: string): TravelTimes {
	if (!matrix.durations || !matrix.distances) {
		throw new Error(`OpenRouteService gave no travel times${matrix.error?.message
			? `: ${matrix.error.message}`
			: ''}`)
	}
	return {
		mode,
		minutes: matrix.durations.map(row => row.map(seconds => seconds == null
			? null
			: Math.round(seconds / 60))),
		km: matrix.distances.map(row => row.map(metres => metres == null
			? null
			: Math.round(metres / 100) / 10)),
		source: SOURCE,
		retrievedAt,
	}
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
		throw new Error('ORS_API_KEY is not set')
	// Five decimals are about a metre, and make the same places hit the same stored answer.
	const locations = points.map(point => [
		Number(point.lon.toFixed(5)),
		Number(point.lat.toFixed(5)),
	])
	return lookups.cached('ors-matrix', `${mode}:${JSON.stringify(locations)}`, 30 * DAY_MS, async () => {
		const res = await fetch(`https://api.heigit.org/openrouteservice/v2/matrix/${TRAVEL_MODES[mode]}`, {
			method: 'POST',
			headers: { 'Authorization': apiKey, 'Content-Type': 'application/json' },
			body: JSON.stringify({
				locations,
				metrics: ['duration', 'distance'],
			}),
			signal: AbortSignal.timeout(20_000),
		})
		const matrix = await res.json().catch(() => ({})) as OrsMatrix
		if (!res.ok) {
			throw new Error(`OpenRouteService request failed (${res.status})${matrix.error?.message
				? `: ${matrix.error.message}`
				: ''}`)
		}
		return toTravelTimes(mode, matrix, new Date().toISOString())
	})
}
