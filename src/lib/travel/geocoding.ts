/**
 * Open-Meteo Geocoding API Integration
 *
 * Converts city names to geographical coordinates
 */

export interface GeocodingResult {
	id: number
	name: string
	latitude: number
	longitude: number
	elevation: number
	feature_code: string
	country_code: string
	admin1_id?: number
	admin2_id?: number
	admin3_id?: number
	admin4_id?: number
	timezone: string
	population?: number
	country_id: number
	country: string
	admin1?: string
	admin2?: string
	admin3?: string
	admin4?: string
}

export interface GeocodingResponse {
	results?: GeocodingResult[]
	generationtime_ms: number
}

/**
 * Geocode a location name to get coordinates
 */
export async function geocodeLocation(locationName: string): Promise<GeocodingResult | null> {
	const url = new URL('https://geocoding-api.open-meteo.com/v1/search')
	url.searchParams.set('name', locationName)
	url.searchParams.set('count', '1')
	url.searchParams.set('language', 'en')
	url.searchParams.set('format', 'json')

	const res = await fetch(url.toString())

	if (!res.ok) {
		throw new Error(`Failed to geocode location: ${locationName}`)
	}

	const data = await res.json() as GeocodingResponse

	if (!data.results || data.results.length === 0) {
		return null
	}

	return data.results[0]
}
