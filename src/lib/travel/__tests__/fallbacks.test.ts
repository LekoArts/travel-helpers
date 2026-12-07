import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { findPlacesTool } from '../../../mastra/tools/find-places-tool'
import { DAILY_LIMITS, LookupError } from '../../cache'
import { findLocation } from '../places'
import { fromValhalla, travelTimes } from '../routes'

vi.mock('../../db', async () => {
	const { createClient } = await import('@libsql/client')
	return {
		database: createClient({ url: ':memory:' }),
	}
})

const limits = { ...DAILY_LIMITS }
/** Every request the code under test sends, by host. */
let asked: string[]
/** What each host answers: a body, or a status to fail with. */
let answers: Record<string, unknown>

const lisbon = {
	results: [
		{
			name: 'Rossio',
			formatted: 'Rossio, Lisbon, Portugal',
			city: 'Lisbon',
			lat: 38.7139,
			lon: -9.1394,
			country_code: 'pt',
			timezone: { name: 'Europe/Lisbon' },
		},
	],
}
const photon = {
	type: 'FeatureCollection',
	features: [
		{
			type: 'Feature',
			properties: {
				name: 'Tower of Belém',
				street: 'Avenida de Brasília',
				city: 'Lisbon',
				country: 'Portugal',
				countrycode: 'PT',
			},
			geometry: {
				type: 'Point',
				coordinates: [-9.2159288, 38.691586],
			},
		},
	],
}
const zones = {
	results: [
		{ country_code: 'US', timezone: 'America/Chicago' },
		{ country_code: 'PT', timezone: 'Europe/Lisbon' },
	],
}
const ors = {
	durations: [
		[0, 600],
		[660, 0],
	],
	distances: [
		[0, 800],
		[850, 0],
	],
}
const valhalla = {
	sources_to_targets: [
		[
			{
				from_index: 0,
				to_index: 0,
				time: 0,
				distance: 0,
			},
			{
				from_index: 0,
				to_index: 1,
				time: 5984,
				distance: 8.155,
			},
		],
		[
			{
				from_index: 1,
				to_index: 0,
				time: 5932,
				distance: 7.951,
			},
			{
				from_index: 1,
				to_index: 1,
				time: null,
				distance: null,
			},
		],
	],
	units: 'kilometers',
}

beforeEach(() => {
	asked = []
	answers = {}
	vi.stubEnv('GEOAPIFY_API_KEY', 'test-key')
	vi.stubEnv('ORS_API_KEY', 'test-key')
	vi.stubGlobal('fetch', vi.fn(async (input: string | URL, init?: RequestInit) => {
		const { host } = new URL(String(input))
		asked.push(host)
		if (host !== 'api.geoapify.com' && host !== 'api.heigit.org' && host !== 'geocoding-api.open-meteo.com')
			expect(new Headers(init?.headers).get('User-Agent')).toContain('travel-helpers')
		const answer = answers[host]
		if (answer === 'down')
			throw new TypeError('fetch failed')
		if (typeof answer === 'number')
			return new Response('{}', { status: answer })
		return Response.json(answer)
	}))
})

afterEach(() => {
	Object.assign(DAILY_LIMITS, limits)
	vi.unstubAllGlobals()
	vi.unstubAllEnvs()
})

describe('finding a position', () => {
	it('says so when the map gives the town around a place, or a namesake, instead of the place', async () => {
		// Geoapify's answer for "Seoul Square, Seoul" on 2026-12-07: the city, matched by the city.
		answers = {
			'api.geoapify.com': {
				results: [
					{
						name: 'Seoul',
						formatted: 'Seoul, South Korea',
						lat: 37.5667,
						lon: 126.9783,
						country_code: 'kr',
						city: 'Seoul',
						timezone: { name: 'Asia/Seoul' },
						rank: { confidence: 0.5, match_type: 'match_by_city_or_disrict' },
					},
				],
			},
		}
		const unsure = await findLocation('Seoul Square, Seoul')

		answers = {
			'api.geoapify.com': {
				results: [
					{
						name: 'Torre de Belém',
						formatted: 'Torre de Belém, Lisbon, Portugal',
						lat: 38.69,
						lon: -9.21,
						country_code: 'pt',
						timezone: { name: 'Europe/Lisbon' },
						rank: { confidence: 1, match_type: 'full_match' },
					},
				],
			},
		}
		const sure = await findLocation('Torre de Belém, sure')

		// The next three are the shapes Geoapify gave live on 2026-12-07.
		const geocoded = (name: string, formatted: string, rank: object, housenumber?: string) => ({
			'api.geoapify.com': {
				results: [
					{
						name,
						formatted,
						lat: 38.71,
						lon: -9.14,
						country_code: 'pt',
						timezone: { name: 'Europe/Lisbon' },
						rank,
					},
				],
				query: {
					parsed: {
						...(housenumber && { housenumber }),
						street: name.toLowerCase(),
					},
				},
			},
		})
		answers = geocoded('Rua Augusta', 'Rua Augusta 90, Lisbon, Portugal', { confidence: 1, confidence_building_level: 1, match_type: 'full_match' }, '90')
		const address = await findLocation('Rua Augusta 90, Lisbon, sure')
		answers = geocoded('West 42nd Street', 'West 42nd Street, New York, NY 10036, United States of America', { confidence: 1, confidence_street_level: 1, match_type: 'full_match' })
		const numberedStreet = await findLocation('West 42nd Street, New York')
		answers = geocoded('Rua Augusta', 'Rua Augusta, Lisbon, Portugal', { confidence: 1, match_type: 'match_by_street' })
		const street = await findLocation('Rua Augusta, Lisbon, sure')
		answers = geocoded('Rua Augusta', 'Rua Augusta 900, 1100-050 Lisbon, Portugal', {
			confidence: 0.5,
			confidence_street_level: 1,
			confidence_building_level: 0,
			match_type: 'full_match',
		}, '900')
		const houseMissing = await findLocation('Rua Augusta 900, Lisbon')
		const houseMissingApart = await findLocation('Rua Augusta, 900, Lisbon')
		answers = geocoded('Rua Augusta', 'Rua Augusta, Lisbon, Portugal', { confidence: 1, match_type: 'match_by_street' }, '900')
		const houseFellBack = await findLocation('Rua Augusta 900, Lisbon, again')

		expect(unsure?.unsure).toContain('did not find "Seoul Square, Seoul" itself')
		expect(sure).not.toHaveProperty('unsure')
		expect(address).not.toHaveProperty('unsure')
		expect(street).not.toHaveProperty('unsure')
		expect(numberedStreet).not.toHaveProperty('unsure')
		expect(houseMissing?.unsure).toContain('did not find "Rua Augusta 900, Lisbon" itself')
		expect(houseMissingApart?.unsure).toContain('did not find "Rua Augusta, 900, Lisbon" itself')
		expect(houseFellBack?.unsure).toContain('did not find "Rua Augusta 900, Lisbon, again" itself')
	})

	it('does not ask the second source after a good answer', async () => {
		answers = { 'api.geoapify.com': lisbon }

		const found = await findLocation('Rossio, Lisbon')

		expect(found).toMatchObject({
			lat: 38.7139,
			city: 'Lisbon',
			timezone: 'Europe/Lisbon',
			source: 'OpenStreetMap via Geoapify',
		})
		expect(asked).toEqual(['api.geoapify.com'])
	})

	it('asks the other sources when the first knows no such place', async () => {
		answers = {
			'api.geoapify.com': { results: [] },
			'photon.komoot.io': { features: [] },
			'geocoding-api.open-meteo.com': { results: [] },
		}

		expect(await findLocation('Nowhere at all')).toBeUndefined()
		expect(asked).toEqual(['api.geoapify.com', 'photon.komoot.io', 'geocoding-api.open-meteo.com'])
	})

	it('asks Photon once the day\'s map requests are used up, and takes the time zone from the city', async () => {
		DAILY_LIMITS.geoapify = 0
		answers = { 'photon.komoot.io': photon, 'geocoding-api.open-meteo.com': zones }

		const found = await findLocation('Torre de Belém')

		expect(found).toEqual({
			name: 'Tower of Belém',
			address: 'Tower of Belém, Avenida de Brasília, Lisbon, Portugal',
			lat: 38.691586,
			lon: -9.2159288,
			countryCode: 'PT',
			city: 'Lisbon',
			timezone: 'Europe/Lisbon',
			source: 'OpenStreetMap via Photon',
		})
		expect(asked).toEqual(['photon.komoot.io', 'geocoding-api.open-meteo.com'])
	})

	it('asks Photon when the first source is down or over its own limit', async () => {
		const inPorto = {
			features: [
				{
					...photon.features[0]!,
					properties: { name: 'Torre dos Clérigos', city: 'Porto', countrycode: 'PT' },
				},
			],
		}
		answers = { 'api.geoapify.com': 503, 'photon.komoot.io': inPorto, 'geocoding-api.open-meteo.com': 500 }
		const whenFailing = await findLocation('Belém tower, failing')
		answers = { ...answers, 'api.geoapify.com': 429 }
		const whenLimited = await findLocation('Belém tower, limited')

		// The zone could not be told, and the place is still found.
		expect(whenFailing).toMatchObject({ source: 'OpenStreetMap via Photon', timezone: '' })
		expect(whenLimited).toMatchObject({ source: 'OpenStreetMap via Photon' })
	})

	it('does not ask another source for a failure none of them can make up for', async () => {
		answers = { 'api.geoapify.com': 401 }
		await expect(findLocation('Refused')).rejects.toThrow('geoapify request failed (401)')

		answers = {
			'api.geoapify.com': { nothing: true },
		}
		await expect(findLocation('Unreadable')).rejects.toMatchObject({ kind: 'upstream-invalid' })
		expect(asked).not.toContain('photon.komoot.io')
	})

	it('finds a place without any key, through Open-Meteo after Photon', async () => {
		vi.stubEnv('GEOAPIFY_API_KEY', '')
		answers = {
			'photon.komoot.io': { features: [] },
			'geocoding-api.open-meteo.com': {
				results: [
					{
						name: 'Lisbon',
						latitude: 38.7167,
						longitude: -9.1333,
						country_code: 'PT',
						admin1: 'Lisbon',
						country: 'Portugal',
						timezone: 'Europe/Lisbon',
					},
				],
			},
		}

		expect(await findLocation('Lisbon')).toEqual({
			name: 'Lisbon',
			address: 'Lisbon, Portugal',
			lat: 38.7167,
			lon: -9.1333,
			countryCode: 'PT',
			timezone: 'Europe/Lisbon',
			source: 'Open-Meteo',
		})
		expect(asked).toEqual(['photon.komoot.io', 'geocoding-api.open-meteo.com'])
	})

	it('reports the first failure when the other sources fail too', async () => {
		DAILY_LIMITS.geoapify = 0
		answers = {
			'photon.komoot.io': { features: 'none' },
			'geocoding-api.open-meteo.com': { results: [] },
		}

		await expect(findLocation('Both fail')).rejects.toMatchObject({ kind: 'quota', provider: 'geoapify' })
	})

	it('asks the keyless sources after Photon\'s own daily limit', async () => {
		DAILY_LIMITS.geoapify = 0
		DAILY_LIMITS.photon = 0
		answers = {
			'geocoding-api.open-meteo.com': { results: [] },
		}

		await expect(findLocation('Capped twice')).rejects.toMatchObject({ kind: 'quota', provider: 'geoapify' })
		expect(asked).toEqual(['geocoding-api.open-meteo.com'])
	})
})

describe('measuring travel times', () => {
	const points = (shift: number) => [
		{ lat: 38.7139 + shift, lon: -9.1394 },
		{ lat: 38.6916 + shift, lon: -9.216 },
	]

	it('does not ask the second source after a good answer', async () => {
		answers = { 'api.heigit.org': ors }

		const times = await travelTimes(points(0.001), 'walk')

		expect(times).toMatchObject({
			minutes: [
				[0, 10],
				[11, 0],
			],
			source: 'OpenRouteService on OpenStreetMap data',
		})
		expect(asked).toEqual(['api.heigit.org'])
	})

	it('asks Valhalla once the day\'s requests are used up', async () => {
		DAILY_LIMITS['ors-matrix'] = 0
		answers = { 'valhalla1.openstreetmap.de': valhalla }

		const times = await travelTimes(points(0.002), 'hike')

		expect(times).toMatchObject({
			mode: 'hike',
			minutes: [
				[0, 100],
				[99, null],
			],
			km: [
				[0, 8.2],
				[8, null],
			],
			source: 'Valhalla (FOSSGIS) on OpenStreetMap data',
		})
		expect(asked).toEqual(['valhalla1.openstreetmap.de'])
		const [, init] = vi.mocked(fetch).mock.calls[0]!
		expect(JSON.parse(String(init!.body))).toMatchObject({
			costing: 'pedestrian',
			units: 'kilometers',
			sources: [
				{ lat: 38.7159, lon: -9.1394 },
				{ lat: 38.6936, lon: -9.216 },
			],
		})
	})

	it('asks Valhalla when the first source cannot be reached', async () => {
		answers = { 'api.heigit.org': 'down', 'valhalla1.openstreetmap.de': valhalla }

		const times = await travelTimes(points(0.003), 'drive')

		expect(times.source).toContain('Valhalla')
		// The failed connection is tried once more before the second source is asked.
		expect(asked).toEqual(['api.heigit.org', 'api.heigit.org', 'valhalla1.openstreetmap.de'])
	})

	it('does not ask Valhalla for a request the first source refused or answered unreadably', async () => {
		answers = { 'api.heigit.org': 400 }
		await expect(travelTimes(points(0.004), 'walk')).rejects.toThrow('OpenRouteService request failed (400)')

		answers = {
			'api.heigit.org': {
				durations: [
					[0],
				],
				distances: [
					[0],
				],
			},
		}
		await expect(travelTimes(points(0.005), 'walk')).rejects.toMatchObject({ kind: 'upstream-invalid' })
		expect(asked).not.toContain('valhalla1.openstreetmap.de')
	})

	it('reports the first failure when Valhalla fails too', async () => {
		DAILY_LIMITS['ors-matrix'] = 0
		answers = { 'valhalla1.openstreetmap.de': 400 }

		await expect(travelTimes(points(0.006), 'walk')).rejects.toMatchObject({ kind: 'quota', provider: 'ors-matrix' })
	})
})

describe('fromValhalla', () => {
	it('refuses a matrix of the wrong size or with cells that are not numbers', () => {
		expect(() => fromValhalla('walk', valhalla, 'now', 3)).toThrow(LookupError)
		expect(() => fromValhalla('walk', {
			sources_to_targets: [
				[
					{ time: '5', distance: 1 },
				],
			],
		}, 'now', 1)).toThrow(LookupError)
		expect(() => fromValhalla('walk', { error: 'Path distance exceeds the max distance limit' }, 'now', 2)).toThrow(LookupError)
	})
})

describe('find_places when the map is out of requests', () => {
	it('still gives the position from the second source, and says the search around it failed', async () => {
		const porto = structuredClone(photon)
		Object.assign(porto.features[0]!.properties, { name: 'Torre dos Clérigos', city: 'Porto' })
		answers = { 'api.geoapify.com': 429, 'photon.komoot.io': porto, 'geocoding-api.open-meteo.com': zones }

		const answer = await findPlacesTool.execute!({
			near: 'Torre dos Clérigos',
			kinds: ['sights'],
			radiusKm: 1,
			limit: 5,
			rank: 'near',
		}, {} as never)

		expect(answer).toMatchObject({
			status: 'success',
			result: {
				around: { name: 'Torre dos Clérigos', source: 'OpenStreetMap via Photon' },
				places: [],
				placesFailed: expect.any(String),
			},
		})
	})
})
