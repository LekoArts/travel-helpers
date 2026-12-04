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
