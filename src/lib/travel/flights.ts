import process from 'node:process'
import { z } from 'zod'
import { HOUR_MS, httpFailure, LookupError, lookups } from '../cache'

/** SerpApi's Google Flights search. Needs `SERPAPI_API_KEY`. */
const SEARCH = 'https://serpapi.com/search.json'

/** The most offers one answer holds. */
const MAX_OFFERS = 10

/**
 * SerpApi's free plan: 250 searches a month, shared by everything that uses the key.
 * A search SerpApi answers from its own hour-long cache is not billed.
 */
const MONTHLY_CAP = 240

/**
 * How long an answer is kept: searches are few, and every offer says when it
 * was read. Not a day, so a morning price watch reads a price from that day.
 */
const KEEP_MS = 12 * HOUR_MS

const airportSchema = z.object({
	id: z.string(),
	/** `YYYY-MM-DD HH:MM` on the airport's own clock. */
	time: z.string().regex(/^\d{4}-\d{2}-\d{2} \d{1,2}:\d{2}$/),
})

const segmentSchema = z.object({
	departure_airport: airportSchema,
	arrival_airport: airportSchema,
	airline: z.string().nullish().catch(undefined),
	flight_number: z.string().nullish().catch(undefined),
})

/** One itinerary of `best_flights` or `other_flights`, from SerpApi's documented Google Flights answer. */
const itinerarySchema = z.object({
	flights: z.array(segmentSchema).min(1),
	total_duration: z.number().int().nonnegative(),
	price: z.number().positive(),
})

/** The parts of an answer read. An answer with an `error` and no flights is Google finding nothing, or a refusal. */
export const serpAnswerSchema = z.object({
	search_metadata: z.object({
		status: z.string().optional(),
	}).optional(),
	best_flights: z.array(z.unknown()).optional(),
	other_flights: z.array(z.unknown()).optional(),
	error: z.string().optional(),
})

export interface FlightLeg {
	from: string
	to: string
	/** Local time at the airport, `YYYY-MM-DDTHH:MM`. */
	departs: string
	arrives: string
	minutes: number
	stops: number
	/** Airline and number of each flight, such as "Ryanair FR 1142". */
	flights: string[]
}

export interface FlightOffer {
	/** For all travelers together, in `currency`. For a return trip, the cheapest round trip that starts with `outbound`. */
	price: number
	currency: string
	outbound: FlightLeg
	/** Who had this price and when it was read. Fares change; this is no hold. */
	seen: string
}

export interface Flights {
	offers: FlightOffer[]
	/** Set for a return trip: the price covers both ways, and the way back is chosen on Google Flights. */
	roundTrip?: string
	source: string
	retrievedAt: string
}

export interface FlightSearch {
	/** IATA code of the airport, such as `BER`. Several may be joined by commas. */
	from: string
	to: string
	/** `YYYY-MM-DD`. */
	departs: string
	/** `YYYY-MM-DD`. Leave out for one way. */
	returns?: string
	adults: number
	currency?: string
}

/** `2027-03-12 7:05` as `2027-03-12T07:05`. */
function localTime(time: string): string {
	const [day, clock] = time.split(' ')
	return `${day}T${clock.padStart(5, '0')}`
}

function toLeg(itinerary: z.infer<typeof itinerarySchema>): FlightLeg {
	const first = itinerary.flights[0]
	const last = itinerary.flights.at(-1)!
	return {
		from: first.departure_airport.id,
		to: last.arrival_airport.id,
		departs: localTime(first.departure_airport.time),
		arrives: localTime(last.arrival_airport.time),
		minutes: itinerary.total_duration,
		stops: itinerary.flights.length - 1,
		flights: itinerary.flights.map(flight => [flight.airline, flight.flight_number].filter(Boolean).join(' ')).filter(Boolean),
	}
}

/** The offers of an answer, cheapest first. An itinerary that does not read is left out on its own. */
export function toOffers(answer: z.infer<typeof serpAnswerSchema>, currency: string, retrievedAt: string): FlightOffer[] {
	const seen = `Google Flights, read ${retrievedAt.slice(0, 16).replace('T', ' ')} UTC`
	return [
		...answer.best_flights ?? [],
		...answer.other_flights ?? [],
	]
		.flatMap((item) => {
			const parsed = itinerarySchema.safeParse(item)
			return parsed.success
				? [
						{
							price: parsed.data.price,
							currency,
							outbound: toLeg(parsed.data),
							seen,
						},
					]
				: []
		})
		.sort((a, b) => a.price - b.price)
		.slice(0, MAX_OFFERS)
}

/** What SerpApi says when Google Flights had nothing for the search: an answer, not a failure. */
const NOTHING_FOUND = /hasn't returned any results/i

/**
 * Flights between two airports on given days, with the prices Google Flights
 * shows now, through SerpApi. No booking link: the fleet gives none. Kept 12
 * hours: a fare changes, and every offer says when it was read. For a return
 * trip one search gives the flights out with the price of the whole trip;
 * the way back is chosen on Google Flights.
 */
export async function searchFlights({ from, to, departs, returns, adults, currency = 'EUR' }: FlightSearch): Promise<Flights> {
	const key = process.env.SERPAPI_API_KEY
	if (!key)
		throw new LookupError('not-configured', 'serpapi-flights', 'SERPAPI_API_KEY is not set')
	const upper = currency.toUpperCase()
	const params = {
		engine: 'google_flights',
		departure_id: from.trim().toUpperCase(),
		arrival_id: to.trim().toUpperCase(),
		outbound_date: departs,
		...(returns
			? { return_date: returns, type: '1' }
			: { type: '2' }),
		adults: String(adults),
		currency: upper,
		hl: 'en',
	}
	return lookups.cached('serpapi-flights', `offers:${JSON.stringify(params)}`, KEEP_MS, async () => {
		const url = `${SEARCH}?${new URLSearchParams({ ...params, api_key: key })}`
		const res = await fetch(url, {
			signal: AbortSignal.timeout(60_000),
		})
		const body = serpAnswerSchema.safeParse(await res.json().catch(() => undefined))
		if (res.status === 401)
			throw new LookupError('not-configured', 'serpapi-flights', 'SerpApi does not accept the key')
		if (!res.ok && !(body.success && body.data.error && NOTHING_FOUND.test(body.data.error))) {
			throw httpFailure('serpapi-flights', res.status, `SerpApi request failed (${res.status})${body.data?.error
				? `: ${body.data.error}`
				: ''}`)
		}
		if (!body.success)
			throw new LookupError('upstream-invalid', 'serpapi-flights', 'SerpApi gave an answer that cannot be read')
		const { error, search_metadata: metadata, best_flights: best, other_flights: other } = body.data
		const found = [
			...best ?? [],
			...other ?? [],
		]
		// Google's own words, such as an airport it does not know. Not stored.
		if (error && !NOTHING_FOUND.test(error))
			throw new Error(`Google Flights could not search: ${error}`)
		// Only a finished search with a list of flights, or Google's "no results", is an answer: anything else is not stored as "no flights".
		if (!error && (metadata?.status !== 'Success' || (best === undefined && other === undefined)))
			throw new LookupError('upstream-invalid', 'serpapi-flights', 'SerpApi gave an answer that cannot be read')
		const retrievedAt = new Date().toISOString()
		const offers = toOffers(body.data, upper, retrievedAt)
		// Flights were found but none reads: a changed answer, not "no flights".
		if (found.length > 0 && offers.length === 0)
			throw new LookupError('upstream-invalid', 'serpapi-flights', 'SerpApi gave an answer that cannot be read')
		return {
			offers,
			...(returns && {
				roundTrip: `Prices are for the round trip, back on ${returns}. The way back is chosen on Google Flights; its times are not here.`,
			}),
			source: 'Google Flights through SerpApi',
			retrievedAt,
		}
	}, { monthlyCap: MONTHLY_CAP })
}
