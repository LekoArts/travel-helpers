import type { Point } from './places'
import list from './data/airports.json'

export interface Airport extends Point {
	/** The three-letter IATA code. */
	code: string
	name: string
	city: string
	/** ISO 3166-1 alpha-2. */
	country: string
	size: 'large' | 'medium' | 'small' | 'seaplane' | 'heliport'
	distanceKm: number
}

/** Where the list is from and of which day. Built by `scripts/build-airports.mjs`. */
export const AIRPORTS_SOURCE = `${list.source.name}, list of ${list.source.date}`

const EARTH_KM = 6371
const rad = (deg: number) => deg * Math.PI / 180

/** Kilometres between two points as the crow flies. */
export function distanceKm(a: Point, b: Point): number {
	const lat = rad(b.lat - a.lat)
	const lon = rad(b.lon - a.lon)
	const h = Math.sin(lat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(lon / 2) ** 2
	return 2 * EARTH_KM * Math.asin(Math.min(1, Math.sqrt(h)))
}

/**
 * The airports with scheduled flights within a distance of a point, nearest
 * first. Read from the list in this repository: no request, no key.
 */
export function nearestAirports({ lat, lon, withinKm }: Point & { withinKm: number }): Airport[] {
	const found: Airport[] = []
	for (const [code, name, city, country, airportLat, airportLon, size] of list.airports as [string, string, string, string, number, number, Airport['size']][]) {
		// A degree of latitude is 111 km everywhere: skip the far ones before the sum.
		if (Math.abs(airportLat - lat) * 111 > withinKm)
			continue
		const away = distanceKm({ lat, lon }, { lat: airportLat, lon: airportLon })
		if (away <= withinKm) {
			found.push({
				code,
				name,
				city,
				country,
				lat: airportLat,
				lon: airportLon,
				size,
				distanceKm: Math.round(away),
			})
		}
	}
	return found.sort((a, b) => a.distanceKm - b.distanceKm)
}
