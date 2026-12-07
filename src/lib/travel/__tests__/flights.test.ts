import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { searchFlightsTool } from '../../../mastra/tools/search-flights-tool'
import { HOUR_MS } from '../../cache'
import { database } from '../../db'
import { explain } from '../errors'
import { searchFlights, serpAnswerSchema, toOffers } from '../flights'

vi.mock('../../db', async () => {
	const { createClient } = await import('@libsql/client')
	return {
		database: createClient({ url: ':memory:' }),
	}
})

function segment(from: string, to: string, departs: string, arrives: string, flight: string, airline = 'Ryanair') {
	return {
		departure_airport: { name: `${from} airport`, id: from, time: departs },
		arrival_airport: { name: `${to} airport`, id: to, time: arrives },
		duration: 165,
		airplane: 'Boeing 737',
		airline,
		airline_logo: 'https://www.gstatic.com/flights/airline_logos/70px/FR.png',
		travel_class: 'Economy',
		flight_number: flight,
		legroom: '30 in',
		extensions: ['Average legroom (30 in)'],
	}
}

/** A Google Flights answer from SerpApi for Berlin to Lisbon, in the shape its documentation shows. */
const berlinLisbon = {
	search_metadata: { id: 'x', status: 'Success', google_flights_url: 'https://www.google.com/travel/flights' },
	search_parameters: { engine: 'google_flights', departure_id: 'BER', arrival_id: 'LIS' },
	best_flights: [
		{
			flights: [
				segment('BER', 'LIS', '2027-03-12 17:10', '2027-03-12 19:55', 'TP 533', 'TAP Air Portugal'),
			],
			total_duration: 225,
			carbon_emissions: { this_flight: 120000 },
			price: 372,
			type: 'Round trip',
			departure_token: 'token-b',
		},
	],
	other_flights: [
		{
			flights: [
				segment('BER', 'LIS', '2027-03-12 7:05', '2027-03-12 9:50', 'FR 1142'),
			],
			total_duration: 225,
			price: 316,
			type: 'Round trip',
			departure_token: 'token-a',
		},
		{
			flights: [
				segment('BER', 'MAD', '2027-03-12 06:00', '2027-03-12 09:10', 'IB 3671', 'Iberia'),
				segment('MAD', 'LIS', '2027-03-12 11:00', '2027-03-12 11:20', 'IB 3106', 'Iberia'),
			],
			layovers: [
				{ duration: 110, name: 'Madrid', id: 'MAD' },
			],
			total_duration: 380,
			price: 401,
			type: 'Round trip',
		},
		{ price: 'cheap' },
	],
}

function answer(body: unknown, status = 200) {
	return new Response(JSON.stringify(body), {
		status,
		headers: { 'Content-Type': 'application/json' },
	})
}

const ask = {
	from: 'BER',
	to: 'LIS',
	departs: '2027-03-12',
	adults: 2,
}

async function stored() {
	return Number((await database.execute('SELECT COUNT(*) AS n FROM lookup_cache WHERE provider = \'serpapi-flights\'').catch(() => ({
		rows: [
			{ n: 0 },
		],
	}))).rows[0]!.n)
}

describe('toOffers', () => {
	it('puts the cheapest first, leaves out what does not read, and says who had the price and when', () => {
		const offers = toOffers(serpAnswerSchema.parse(berlinLisbon), 'EUR', '2026-12-07T09:40:12.000Z')

		expect(offers.map(offer => offer.price)).toEqual([316, 372, 401])
		expect(offers[0]).toEqual({
			price: 316,
			currency: 'EUR',
			outbound: {
				from: 'BER',
				to: 'LIS',
				departs: '2027-03-12T07:05',
				arrives: '2027-03-12T09:50',
				minutes: 225,
				stops: 0,
				flights: ['Ryanair FR 1142'],
			},
			seen: 'Google Flights, read 2026-12-07 09:40 UTC',
		})
		expect(offers[2].outbound).toMatchObject({
			from: 'BER',
			to: 'LIS',
			stops: 1,
			flights: ['Iberia IB 3671', 'Iberia IB 3106'],
		})
	})
})

describe('searchFlights', () => {
	beforeEach(async () => {
		vi.stubEnv('SERPAPI_API_KEY', 'test-key')
		await database.execute('DELETE FROM lookup_cache WHERE provider = \'serpapi-flights\'').catch(() => {})
		await database.execute('DELETE FROM provider_calls WHERE provider = \'serpapi-flights\'').catch(() => {})
	})

	afterEach(() => {
		vi.unstubAllGlobals()
		vi.unstubAllEnvs()
	})

	it('answers "not set up" without a key and asks nothing', async () => {
		vi.stubEnv('SERPAPI_API_KEY', '')
		const fetched = vi.fn()
		vi.stubGlobal('fetch', fetched)

		const failure = await searchFlights(ask).catch(error => error)

		expect(failure).toMatchObject({ kind: 'not-configured', provider: 'serpapi-flights' })
		expect(explain(failure)).toBe('The flight search lookup is not set up.')
		expect(fetched).not.toHaveBeenCalled()
	})

	it('asks Google Flights for a round trip with the key, and keeps the answer 12 hours', async () => {
		const fetched = vi.fn(async () => answer(berlinLisbon))
		vi.stubGlobal('fetch', fetched)

		const first = await searchFlights({ ...ask, returns: '2027-03-19' })
		const again = await searchFlights({ ...ask, returns: '2027-03-19' })

		expect(fetched).toHaveBeenCalledTimes(1)
		const url = new URL((fetched.mock.calls[0] as unknown as [string])[0])
		expect(url.origin + url.pathname).toBe('https://serpapi.com/search.json')
		expect(Object.fromEntries(url.searchParams)).toEqual({
			engine: 'google_flights',
			departure_id: 'BER',
			arrival_id: 'LIS',
			outbound_date: '2027-03-12',
			return_date: '2027-03-19',
			type: '1',
			adults: '2',
			currency: 'EUR',
			hl: 'en',
			api_key: 'test-key',
		})
		expect(first.source).toBe('Google Flights through SerpApi')
		expect(first.roundTrip).toContain('round trip, back on 2027-03-19')
		expect(first.offers).toHaveLength(3)
		expect(again).toEqual(first)
		expect(await stored()).toBe(1)
		const row = (await database.execute('SELECT key, data, expires_at FROM lookup_cache WHERE provider = \'serpapi-flights\'')).rows[0]!
		expect(Number(row.expires_at) - Date.now()).toBeGreaterThan(12 * HOUR_MS - 60_000)
		expect(Number(row.expires_at) - Date.now()).toBeLessThanOrEqual(12 * HOUR_MS)
		for (const kept of [
			String(row.key),
			String(row.data),
		]) {
			expect(kept).not.toContain('test-key')
			expect(kept).not.toMatch(/token|google\.com\/travel/)
		}
	})

	it('asks one way without a return date, and passes several airports on', async () => {
		const fetched = vi.fn(async () => answer({ ...berlinLisbon, best_flights: undefined, other_flights: [] }))
		vi.stubGlobal('fetch', fetched)

		const found = await searchFlights({ ...ask, from: 'ber,ham' })

		const url = new URL((fetched.mock.calls[0] as unknown as [string])[0])
		expect(url.searchParams.get('type')).toBe('2')
		expect(url.searchParams.has('return_date')).toBe(false)
		expect(url.searchParams.get('departure_id')).toBe('BER,HAM')
		expect(found.offers).toEqual([])
		expect(found).not.toHaveProperty('roundTrip')
	})

	it('takes "no results" from Google as no flights, not as a failure', async () => {
		vi.stubGlobal('fetch', vi.fn(async () => answer({
			search_metadata: { status: 'Success' },
			error: 'Google Flights hasn\'t returned any results for this query.',
		})))

		expect((await searchFlights(ask)).offers).toEqual([])
	})

	it('labels prices with the currency asked for', async () => {
		const fetched = vi.fn(async () => answer(berlinLisbon))
		vi.stubGlobal('fetch', fetched)

		const found = await searchFlights({ ...ask, currency: 'usd' })

		expect(new URL((fetched.mock.calls[0] as unknown as [string])[0]).searchParams.get('currency')).toBe('USD')
		expect(found.offers.map(offer => offer.currency)).toEqual(['USD', 'USD', 'USD'])
	})

	it.each([
		[
			'flights that are no list',
			{ ...berlinLisbon, best_flights: 'many' },
		],
		[
			'flights found of which none reads',
			{
				other_flights: [
					{ price: 'cheap' },
					{ flights: [] },
				],
			},
		],
		['no JSON at all', 'oops'],
		['an empty answer', {}],
		[
			'a search still running',
			{
				search_metadata: { status: 'Processing' },
			},
		],
		[
			'a finished search without a list of flights',
			{
				search_metadata: { status: 'Success' },
			},
		],
	])('refuses an answer that does not read, and stores nothing: %s', async (_, body) => {
		vi.stubGlobal('fetch', vi.fn(async () => typeof body === 'string'
			? new Response(body)
			: answer(body)))

		await expect(searchFlights(ask)).rejects.toMatchObject({ kind: 'upstream-invalid', provider: 'serpapi-flights' })
		expect(await stored()).toBe(0)
	})

	it('passes on what Google says when it could not search, and stores nothing', async () => {
		vi.stubGlobal('fetch', vi.fn(async () => answer({ error: 'Unsupported `XXX` departure_id.' }, 400)))

		await expect(searchFlights({ ...ask, from: 'XXX' })).rejects.toThrow('Unsupported `XXX` departure_id.')
		expect(await stored()).toBe(0)
	})

	it('names a key SerpApi refuses as not set up', async () => {
		vi.stubGlobal('fetch', vi.fn(async () => answer({ error: 'Invalid API key.' }, 401)))

		await expect(searchFlights(ask)).rejects.toMatchObject({ kind: 'not-configured', provider: 'serpapi-flights' })
	})

	it('says a refused key is not set up even when an old answer is kept', async () => {
		vi.stubGlobal('fetch', vi.fn(async () => answer(berlinLisbon)))
		await searchFlights(ask)
		await database.execute('UPDATE lookup_cache SET expires_at = 0 WHERE provider = \'serpapi-flights\'')
		vi.stubGlobal('fetch', vi.fn(async () => answer({ error: 'Invalid API key.' }, 401)))

		await expect(searchFlights(ask)).rejects.toMatchObject({ kind: 'not-configured', provider: 'serpapi-flights' })

		// A busy server still answers from the old copy, with the date it was read.
		vi.stubGlobal('fetch', vi.fn(async () => new Response('busy', { status: 503 })))
		expect((await searchFlights(ask)).offers).toHaveLength(3)
	})

	it('names a used-up plan or a busy server for what they are', async () => {
		vi.stubGlobal('fetch', vi.fn(async () => answer({ error: 'Your account has run out of searches.' }, 429)))
		await expect(searchFlights(ask)).rejects.toMatchObject({ kind: 'quota', provider: 'serpapi-flights' })

		vi.stubGlobal('fetch', vi.fn(async () => new Response('busy', { status: 503 })))
		await expect(searchFlights({ ...ask, adults: 1 })).rejects.toMatchObject({ kind: 'transient', provider: 'serpapi-flights' })
	})

	it('stops at the monthly cap below the free 250', async () => {
		await database.execute({
			sql: 'INSERT INTO provider_calls (provider, day, calls) VALUES (?, ?, ?)',
			args: [
				'serpapi-flights',
				new Date().toISOString().slice(0, 7),
				240,
			],
		})
		const fetched = vi.fn(async () => answer(berlinLisbon))
		vi.stubGlobal('fetch', fetched)

		await expect(searchFlights(ask)).rejects.toMatchObject({ kind: 'quota', period: 'month' })
		expect(fetched).not.toHaveBeenCalled()
	})
})

describe('search_flights', () => {
	afterEach(() => {
		vi.unstubAllGlobals()
		vi.unstubAllEnvs()
	})

	it('refuses a flight back before the flight out without asking', async () => {
		const fetched = vi.fn()
		vi.stubGlobal('fetch', fetched)

		const result = await searchFlightsTool.execute!({
			from: 'BER',
			to: 'LIS',
			departs: '2027-03-19',
			returns: '2027-03-12',
			adults: 1,
			currency: 'EUR',
		}, {} as never)

		expect(result).toEqual({ status: 'error', errorMessage: 'The flight back is before the flight out.' })
		expect(fetched).not.toHaveBeenCalled()
	})

	it('says it is not set up instead of throwing when the key is missing', async () => {
		vi.stubEnv('SERPAPI_API_KEY', '')

		const result = await searchFlightsTool.execute!({
			from: 'MUC',
			to: 'OPO',
			departs: '2027-04-01',
			adults: 1,
			currency: 'EUR',
		}, {} as never)

		expect(result).toEqual({ status: 'error', errorMessage: 'The flight search lookup is not set up.' })
	})

	it('takes only IATA codes', async () => {
		const valid = async (input: object) => {
			const checked = await searchFlightsTool.inputSchema!['~standard'].validate(input)
			return !checked.issues
		}
		expect(await valid({ from: 'Berlin', to: 'LIS', departs: '2027-04-01' })).toBe(false)
		expect(await valid({ from: 'BER,HAM', to: 'lis', departs: '2027-04-01' })).toBe(true)
	})
})
