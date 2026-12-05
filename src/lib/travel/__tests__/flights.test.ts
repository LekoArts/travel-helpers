import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { searchFlightsTool } from '../../../mastra/tools/search-flights-tool'
import { HOUR_MS, lookups } from '../../cache'
import { database } from '../../db'
import { kiwiAnswerSchema, searchFlights, toOffers } from '../flights'

vi.mock('../../db', async () => {
	const { createClient } = await import('@libsql/client')
	return {
		database: createClient({ url: ':memory:' }),
	}
})

function segment(from: string, to: string, departs: string, arrives: string, flight: string, carrier = 'Ryanair') {
	return {
		from,
		to,
		fromCity: from,
		toCity: to,
		departureTime: departs,
		arrivalTime: arrives,
		durationSeconds: 3600,
		carrier: flight.slice(0, 2),
		carrierName: carrier,
		flightNumber: flight,
		cabinClass: 'Economy',
	}
}

/** Kiwi's `search-flight` answer for Berlin to Lisbon, 12 to 19 March 2027, two adults, read live on 2026-12-05 and cut to three itineraries. */
const berlinLisbon = {
	query: 'BER → LIS on 12/03/2027, returning 19/03/2027, 2 adults',
	currency: 'EUR',
	passengers: { adults: 2, children: 0, infants: 0 },
	resultsCount: 3,
	itineraries: [
		{
			id: 'b',
			tripType: 'return',
			price: 372,
			priceFormatted: '372 EUR',
			bookingUrl: 'https://kiwi.com/u/tap',
			outbound: {
				from: 'BER',
				to: 'LIS',
				departureTime: '2027-03-12T17:10:00',
				arrivalTime: '2027-03-12T19:55:00',
				durationSeconds: 13500,
				stops: 0,
				segments: [
					segment('BER', 'LIS', '2027-03-12T17:10:00', '2027-03-12T19:55:00', 'TP533', 'TAP Air Portugal'),
				],
			},
			inbound: {
				from: 'LIS',
				to: 'BER',
				departureTime: '2027-03-19T12:00:00',
				arrivalTime: '2027-03-19T16:30:00',
				durationSeconds: 12600,
				stops: 0,
				segments: [
					segment('LIS', 'BER', '2027-03-19T12:00:00', '2027-03-19T16:30:00', 'TP532', 'TAP Air Portugal'),
				],
			},
			baggage: { personalItem: 2, cabinBag: 2, checkedBag: 0 },
		},
		{
			id: 'a',
			tripType: 'return',
			price: 316,
			priceFormatted: '316 EUR',
			bookingUrl: 'https://kiwi.com/u/tch2p973ks',
			imageId: 'lisbon_pt',
			baggage: { personalItem: 2, cabinBag: 0, checkedBag: 0 },
			outbound: {
				from: 'BER',
				to: 'LIS',
				departureTime: '2027-03-12T11:35:00',
				arrivalTime: '2027-03-12T14:20:00',
				durationSeconds: 13500,
				stops: 0,
				route: ['BER', 'LIS'],
				segments: [
					segment('BER', 'LIS', '2027-03-12T11:35:00', '2027-03-12T14:20:00', 'FR1142'),
				],
			},
			inbound: {
				from: 'LIS',
				to: 'BER',
				departureTime: '2027-03-19T06:20:00',
				arrivalTime: '2027-03-19T10:50:00',
				durationSeconds: 12600,
				stops: 0,
				segments: [
					segment('LIS', 'BER', '2027-03-19T06:20:00', '2027-03-19T10:50:00', 'FR1143'),
				],
			},
		},
		{ id: 'broken', price: 'cheap', bookingUrl: 'not a url' },
	],
	searchTimeMs: 884,
	error: null,
}

/** The answer as Kiwi's MCP server sends it: one server-sent event holding the JSON-RPC message. */
function event(structuredContent: unknown, extra: object = {}): Response {
	const message = {
		jsonrpc: '2.0',
		id: 1,
		result: {
			content: [
				{ type: 'text', text: '…' },
			],
			structuredContent,
			...extra,
		},
	}
	return new Response(`event: message\ndata: ${JSON.stringify(message)}\n\n`, {
		status: 200,
		headers: { 'Content-Type': 'text/event-stream' },
	})
}

const stored = async () => (await database.execute('SELECT count(*) AS n FROM lookup_cache WHERE provider = \'kiwi\'')).rows[0]!.n

describe('toOffers', () => {
	it('puts the cheapest first, leaves out what does not read, and says who had the price and when', () => {
		const offers = toOffers(kiwiAnswerSchema.parse(berlinLisbon), '2026-12-05T09:40:12.000Z')

		expect(offers.map(offer => offer.price)).toEqual([316, 372])
		expect(offers[0]).toEqual({
			price: 316,
			currency: 'EUR',
			outbound: {
				from: 'BER',
				to: 'LIS',
				departs: '2027-03-12T11:35',
				arrives: '2027-03-12T14:20',
				minutes: 225,
				stops: 0,
				flights: ['Ryanair FR1142'],
			},
			inbound: {
				from: 'LIS',
				to: 'BER',
				departs: '2027-03-19T06:20',
				arrives: '2027-03-19T10:50',
				minutes: 210,
				stops: 0,
				flights: ['Ryanair FR1143'],
			},
			bags: { personal: 2, cabin: 0, checked: 0 },
			seen: 'Kiwi.com, read 2026-12-05 09:40 UTC',
		})
		expect(offers.every(offer => offer.seen.startsWith('Kiwi.com, read '))).toBe(true)
		expect(JSON.stringify(offers)).not.toContain('kiwi.com/u/')
		expect(offers.every(offer => !('bookingUrl' in offer))).toBe(true)
	})
})

describe('searchFlights', () => {
	beforeEach(async () => {
		await database.execute('DELETE FROM lookup_cache WHERE provider = \'kiwi\'').catch(() => {})
		await database.execute('DELETE FROM provider_calls WHERE provider = \'kiwi\'').catch(() => {})
	})

	afterEach(() => {
		vi.unstubAllGlobals()
	})

	it('asks Kiwi\'s search-flight with its own names for the dates and travelers, and keeps the answer an hour', async () => {
		const fetched = vi.fn(async () => event(berlinLisbon))
		vi.stubGlobal('fetch', fetched)

		const first = await searchFlights({
			from: 'BER',
			to: 'LIS',
			departs: '2027-03-12',
			returns: '2027-03-19',
			adults: 2,
		})
		const again = await searchFlights({
			from: 'BER',
			to: 'LIS',
			departs: '2027-03-12',
			returns: '2027-03-19',
			adults: 2,
		})

		expect(fetched).toHaveBeenCalledTimes(1)
		const [url, init] = fetched.mock.calls[0] as unknown as [string, RequestInit]
		expect(url).toBe('https://mcp.kiwi.com')
		expect((init.headers as Record<string, string>).Accept).toContain('text/event-stream')
		expect(JSON.parse(init.body as string)).toEqual({
			jsonrpc: '2.0',
			id: 1,
			method: 'tools/call',
			params: {
				name: 'search-flight',
				arguments: {
					flyFrom: 'BER',
					flyTo: 'LIS',
					departureDate: '12/03/2027',
					returnDate: '19/03/2027',
					adults: 2,
					currency: 'EUR',
					locale: 'en',
				},
			},
		})
		expect(first.source).toBe('Kiwi.com')
		expect(first.offers).toHaveLength(2)
		expect(again).toEqual(first)
		expect(await stored()).toBe(1)
		const kept = (await database.execute('SELECT data FROM lookup_cache WHERE provider = \'kiwi\'')).rows[0]!.data
		expect(String(kept)).not.toContain('kiwi.com/u/')
	})

	it('never reads back an answer kept before booking links were left out', async () => {
		const args = {
			flyFrom: 'BER',
			flyTo: 'LIS',
			departureDate: '12/03/2027',
			adults: 1,
			currency: 'EUR',
			locale: 'en',
		}
		const old = {
			offers: [
				{ price: 99, currency: 'EUR', bookingUrl: 'https://kiwi.com/u/old' },
			],
			source: 'Kiwi.com',
			retrievedAt: '2026-12-05T09:00:00.000Z',
		}
		await lookups.cached('kiwi', JSON.stringify(args), HOUR_MS, async () => old)
		const fetched = vi.fn(async () => event(berlinLisbon))
		vi.stubGlobal('fetch', fetched)

		const answer = await searchFlights({
			from: 'BER',
			to: 'LIS',
			departs: '2027-03-12',
			adults: 1,
		})

		expect(fetched).toHaveBeenCalledTimes(1)
		expect(JSON.stringify(answer)).not.toContain('bookingUrl')
	})

	it('sends no return date for one way', async () => {
		const fetched = vi.fn(async () => event({ ...berlinLisbon, itineraries: [] }))
		vi.stubGlobal('fetch', fetched)

		const answer = await searchFlights({
			from: 'Berlin',
			to: 'Lisbon',
			departs: '2027-03-12',
			adults: 1,
		})

		const body = JSON.parse((fetched.mock.calls[0] as unknown as [string, RequestInit])[1].body as string)
		expect(body.params.arguments).not.toHaveProperty('returnDate')
		expect(answer.offers).toEqual([])
	})

	it.each([
		[
			'itineraries that are no list',
			{ ...berlinLisbon, itineraries: 'many' },
		],
		['an empty answer', {}],
		[
			'prices without a currency',
			{ ...berlinLisbon, currency: null },
		],
		[
			'flights found of which none reads',
			{
				...berlinLisbon,
				itineraries: [
					{ price: 'cheap' },
					{ bookingUrl: 'nowhere' },
				],
			},
		],
	])('refuses an answer that does not read, and stores nothing: %s', async (_, content) => {
		vi.stubGlobal('fetch', vi.fn(async () => event(content)))

		await expect(searchFlights({
			from: 'BER',
			to: 'LIS',
			departs: '2027-03-12',
			adults: 1,
		})).rejects.toMatchObject({ kind: 'upstream-invalid', provider: 'kiwi' })
		expect(await stored()).toBe(0)
	})

	it('labels prices with the currency Kiwi answered in', async () => {
		vi.stubGlobal('fetch', vi.fn(async () => event({ ...berlinLisbon, currency: 'USD' })))

		const answer = await searchFlights({
			from: 'BER',
			to: 'LIS',
			departs: '2027-03-12',
			adults: 2,
			currency: 'usd',
		})

		expect(answer.offers.map(offer => offer.currency)).toEqual(['USD', 'USD'])
	})

	it('passes on what Kiwi says when it could not search, and stores nothing', async () => {
		vi.stubGlobal('fetch', vi.fn(async () => event({ error: 'Unknown location: Atlantis' })))

		await expect(searchFlights({
			from: 'Atlantis',
			to: 'LIS',
			departs: '2027-03-12',
			adults: 1,
		})).rejects.toThrow('Unknown location: Atlantis')
		expect(await stored()).toBe(0)
	})

	it('names a busy server as a passing failure', async () => {
		vi.stubGlobal('fetch', vi.fn(async () => new Response('busy', { status: 503 })))

		await expect(searchFlights({
			from: 'BER',
			to: 'LIS',
			departs: '2027-03-12',
			adults: 1,
		})).rejects.toMatchObject({ kind: 'transient', provider: 'kiwi' })
	})
})

describe('search_flights', () => {
	afterEach(() => {
		vi.unstubAllGlobals()
	})

	it('refuses a flight back before the flight out without asking', async () => {
		const fetched = vi.fn()
		vi.stubGlobal('fetch', fetched)

		const answer = await searchFlightsTool.execute!({
			from: 'BER',
			to: 'LIS',
			departs: '2027-03-19',
			returns: '2027-03-12',
			adults: 1,
			currency: 'EUR',
		}, {} as never)

		expect(answer).toEqual({ status: 'error', errorMessage: 'The flight back is before the flight out.' })
		expect(fetched).not.toHaveBeenCalled()
	})

	it('answers a failure in a sentence instead of throwing', async () => {
		await database.execute('DELETE FROM lookup_cache WHERE provider = \'kiwi\'').catch(() => {})
		vi.stubGlobal('fetch', vi.fn(async () => new Response('busy', { status: 503 })))

		const answer = await searchFlightsTool.execute!({
			from: 'MUC',
			to: 'OPO',
			departs: '2027-04-01',
			adults: 1,
			currency: 'EUR',
		}, {} as never)

		expect(answer).toMatchObject({ status: 'error' })
		expect((answer as { errorMessage: string }).errorMessage).toMatch(/\S/)
	})
})
