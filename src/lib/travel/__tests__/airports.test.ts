import { describe, expect, it, vi } from 'vitest'
import { findAirportsTool } from '../../../mastra/tools/find-airports-tool'
import { AIRPORTS_SOURCE, distanceKm, nearestAirports } from '../airports'
import list from '../data/airports.json'

const lisbon = { lat: 38.7139, lon: -9.1394 }

describe('the airport list', () => {
	it('names where it is from and of which day, and holds one entry per code', () => {
		expect(list.source.name).toBe('OurAirports')
		expect(list.source.date).toMatch(/^\d{4}-\d{2}-\d{2}$/)
		expect(AIRPORTS_SOURCE).toBe(`OurAirports, list of ${list.source.date}`)

		const codes = list.airports.map(row => row[0])
		expect(codes.length).toBeGreaterThan(3000)
		expect(new Set(codes).size).toBe(codes.length)
		for (const row of list.airports) {
			expect(row).toHaveLength(7)
			expect(row[0]).toMatch(/^[A-Z]{3}$/)
		}
	})
})

describe('distanceKm', () => {
	it('measures Berlin to Lisbon as the crow flies', () => {
		const km = distanceKm({ lat: 52.3617, lon: 13.5023 }, { lat: 38.7813, lon: -9.1359 })

		expect(km).toBeGreaterThan(2300)
		expect(km).toBeLessThan(2330)
	})

	it('is nothing between a point and itself, and crosses the date line the short way', () => {
		expect(distanceKm(lisbon, lisbon)).toBe(0)
		expect(distanceKm({ lat: 0, lon: 179.5 }, { lat: 0, lon: -179.5 })).toBeCloseTo(111.2, 0)
	})
})

describe('nearestAirports', () => {
	it('finds Lisbon\'s airport first, with its code, country and distance', () => {
		const [first] = nearestAirports({ ...lisbon, withinKm: 100 })

		expect(first).toMatchObject({
			code: 'LIS',
			city: 'Lisbon',
			country: 'PT',
			size: 'large',
			distanceKm: 8,
		})
	})

	it('keeps to the distance, nearest first', () => {
		const within = nearestAirports({ ...lisbon, withinKm: 300 })

		expect(within.map(airport => airport.code)).toEqual(expect.arrayContaining(['LIS', 'FAO', 'OPO']))
		expect(within.every(airport => airport.distanceKm <= 300)).toBe(true)
		expect(within.map(airport => airport.distanceKm)).toEqual([
			...within.map(airport => airport.distanceKm),
		].sort((a, b) => a - b))
		expect(nearestAirports({ ...lisbon, withinKm: 5 })).toEqual([])
	})

	it('finds an airport across the date line', () => {
		// Taveuni, Fiji, lies at 179.9 west; this point is at 179.9 east.
		expect(nearestAirports({ lat: -16.69, lon: 179.9, withinKm: 60 }).map(airport => airport.code)).toContain('TVU')
	})

	it('finds nothing in the middle of the ocean', () => {
		expect(nearestAirports({ lat: -48.9, lon: -123.4, withinKm: 500 })).toEqual([])
	})
})

describe('find_airports', () => {
	it('answers for coordinates without any request, and names the list', async () => {
		const fetched = vi.fn()
		vi.stubGlobal('fetch', fetched)

		const answer = await findAirportsTool.execute!({ lat: lisbon.lat, lon: lisbon.lon, withinKm: 100 }, {} as never) as { status: string, result: { airports: { code: string }[], source: string } }
		vi.unstubAllGlobals()

		expect(answer.status).toBe('success')
		expect(answer.result.airports[0]!.code).toBe('LIS')
		expect(answer.result.source).toBe(AIRPORTS_SOURCE)
		expect(fetched).not.toHaveBeenCalled()
	})

	it('wants a place or a position', async () => {
		expect(await findAirportsTool.execute!({ withinKm: 100 }, {} as never)).toEqual({
			status: 'error',
			errorMessage: 'Give a place name, or both lat and lon.',
		})
	})
})
