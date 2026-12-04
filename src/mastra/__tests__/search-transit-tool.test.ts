import { afterEach, describe, expect, it, vi } from 'vitest'
import lisbon from '../../lib/travel/__tests__/__fixtures__/transitous-lisbon.json'
import { searchTransitTool } from '../tools/search-transit-tool'

// The lookup store of a test file is its own, in memory: files run side by side, and one on disk gets locked.
vi.mock('../../lib/db', async () => {
	const { createClient } = await import('@libsql/client')
	return {
		database: createClient({ url: ':memory:' }),
	}
})

// Tests share the lookup cache on disk: positions nobody asked about before.
function end(name: string) {
	return {
		name,
		lat: Number((38 + Math.random()).toFixed(4)),
		lon: Number((-9 - Math.random()).toFixed(4)),
	}
}
const search = (input: unknown) => searchTransitTool.execute!(input as never, {} as never) as Promise<{ status: string, errorMessage?: string, result?: { from: unknown, connections: unknown[] } }>
// The zone of the start, then the connections: one answer serves both requests.
function answers(body: unknown, status = 200) {
	return vi.stubGlobal('fetch', vi.fn(async (url: URL | string) => String(url).includes('open-meteo')
		? new Response(JSON.stringify({ timezone: 'Europe/Lisbon' }))
		: new Response(JSON.stringify(body), { status })))
}

describe('search_transit', () => {
	afterEach(() => vi.unstubAllGlobals())

	it('answers with the connections and where it put each end', async () => {
		answers(lisbon)
		const from = end('Rossio')

		const answer = await search({
			from,
			to: end('Torre de Belém'),
			date: '2026-12-08',
			time: '10:00',
		})

		expect(answer.status).toBe('success')
		expect(answer.result!.from).toEqual({ name: 'Rossio', at: `${from.lat}, ${from.lon}` })
		expect(answer.result!.connections).toHaveLength(3)
	})

	it('says a date outside the timetables as it is, with the two ends, instead of failing', async () => {
		answers({ error: 'Search interval is outside of loaded timetable' }, 400)
		const from = end('Rossio')
		const to = end('Torre de Belém')

		expect(await search({
			from,
			to,
			date: '2027-12-08',
			time: '10:00',
		})).toEqual({
			status: 'error',
			errorMessage: `No published timetable covers that date yet. Looked from "${from.lat}, ${from.lon}" to "${to.lat}, ${to.lon}".`,
		})
	})

	describe('an end where nothing stops', () => {
		const none = { itineraries: [] }
		/** The timetables answer in turn; the stops around a point are `stops` of it. */
		function world(plans: unknown[], stops: (lat: number) => unknown) {
			const asked: string[] = []
			vi.stubGlobal('fetch', vi.fn(async (given: URL | string) => {
				const url = new URL(String(given))
				if (url.hostname.includes('open-meteo'))
					return new Response(JSON.stringify({ timezone: 'Europe/Lisbon' }))
				asked.push(`${url.pathname.split('/').at(-1)} ${url.searchParams.get('fromPlace') ?? url.searchParams.get('min')}`)
				return url.pathname.endsWith('/stops')
					? new Response(JSON.stringify(stops(Number(url.searchParams.get('min')!.split(',')[0]))))
					: new Response(JSON.stringify(plans.shift()))
			}))
			return asked
		}
		const metro = (point: { lat: number, lon: number }) => ({
			name: 'Aeroporto',
			lat: point.lat + 0.01,
			lon: point.lon,
			modes: ['SUBWAY'],
		})

		it('looks once more from the station next to it, and says that it did', async () => {
			const from = end('Humberto Delgado Airport')
			const to = end('Rossio')
			// Only the start has a station near it.
			const asked = world([none, lisbon], south => south < from.lat && from.lat - south < 0.03
				? [
						metro(from),
					]
				: [])

			const answer = await search({
				from,
				to,
				date: '2026-12-08',
				time: '10:00',
			})

			expect(answer.status).toBe('success')
			expect(answer.result!.connections).toHaveLength(3)
			expect(answer.result).toMatchObject({
				from: { name: 'Humberto Delgado Airport', at: `the station "Aeroporto", 1.1 km from ${from.lat}, ${from.lon}; the times are to and from the station, the way between it and the place comes on top` },
				to: { name: 'Rossio', at: `${to.lat}, ${to.lon}` },
			})
			expect(asked.filter(ask => ask.startsWith('plan'))).toEqual([
				`plan ${from.lat.toFixed(4)},${from.lon.toFixed(4)}`,
				`plan ${(from.lat + 0.01).toFixed(4)},${from.lon.toFixed(4)}`,
			])
		})

		it('says there is no connection, from where it looked last, when the station has none either', async () => {
			const from = end('Airfield')
			world([none, none], () => [
				metro(from),
			])

			const answer = await search({
				from,
				to: end('Rossio'),
				date: '2026-12-08',
				time: '10:00',
			})

			expect(answer.status).toBe('error')
			expect(answer.errorMessage).toContain('No public transport connection was found')
			expect(answer.errorMessage).toContain('Looked from "the station "Aeroporto"')
		})

		it('looks only once where no station is near, and where the end is at its station already', async () => {
			const from = end('Open sea')
			const to = end('Rossio')
			const asked = world([none], south => south < to.lat && to.lat - south < 0.03
				? [
						{
							...metro(to),
							lat: to.lat + 0.001,
						},
					]
				: [])

			expect(await search({
				from,
				to,
				date: '2026-12-08',
				time: '10:00',
			})).toEqual({
				status: 'error',
				errorMessage: `No public transport connection was found between these two points. Looked from "${from.lat}, ${from.lon}" to "${to.lat}, ${to.lon}".`,
			})
			expect(asked.filter(ask => ask.startsWith('plan'))).toHaveLength(1)
		})

		it('keeps to the first answer when the stops cannot be had', async () => {
			const from = end('Airfield')
			world([none], () => ({ error: 'no list' }))

			const answer = await search({
				from,
				to: end('Rossio'),
				date: '2026-12-08',
				time: '10:00',
			})

			expect(answer.errorMessage).toContain('No public transport connection was found')
			expect(answer.errorMessage).toContain(`Looked from "${from.lat}, ${from.lon}"`)
		})

		it('asks for no stops after a good answer, or for a date no timetable covers', async () => {
			const good = world([lisbon], () => [])
			await search({
				from: end('Rossio'),
				to: end('Belém'),
				date: '2026-12-08',
				time: '10:00',
			})
			expect(good.some(ask => ask.startsWith('stops'))).toBe(false)

			const fetch = vi.fn(async (url: URL | string) => String(url).includes('open-meteo')
				? new Response(JSON.stringify({ timezone: 'Europe/Lisbon' }))
				: new Response(JSON.stringify({ error: 'Search interval is outside of loaded timetable' }), { status: 400 }))
			vi.stubGlobal('fetch', fetch)
			await search({
				from: end('Rossio'),
				to: end('Belém'),
				date: '2027-12-08',
				time: '10:00',
			})
			expect(fetch.mock.calls.some(([url]) => String(url).includes('/stops'))).toBe(false)
		})
	})

	it('words a provider in trouble for a traveler', async () => {
		answers('Bad Gateway', 502)

		expect(await search({
			from: end('A'),
			to: end('B'),
			date: '2026-12-08',
			time: '10:00',
		})).toEqual({
			status: 'error',
			errorMessage: 'The public transport lookup cannot be reached right now. Try again in a minute.',
		})
	})
})
