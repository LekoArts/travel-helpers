import { z } from 'zod'
import { HOUR_MS, httpFailure, LookupError, lookups } from '../cache'
import { contactAgent } from './transit'

/** Kiwi.com's own MCP server for flight search. Public, no key, no account. */
const KIWI_MCP = 'https://mcp.kiwi.com'

/** The most offers one answer holds. Kiwi sends about fifteen. */
const MAX_OFFERS = 10

const segmentSchema = z.object({
	from: z.string(),
	to: z.string(),
	departureTime: z.string(),
	arrivalTime: z.string(),
	carrierName: z.string().nullish().catch(undefined),
	flightNumber: z.string().nullish().catch(undefined),
})

const legSchema = z.object({
	from: z.string(),
	to: z.string(),
	departureTime: z.string(),
	arrivalTime: z.string(),
	durationSeconds: z.number().int().nonnegative(),
	stops: z.number().int().nonnegative(),
	segments: z.array(segmentSchema).min(1),
})

/**
 * The fields read from one itinerary of `search-flight`, written from a live
 * answer on 2026-12-05 (Berlin to Lisbon). Times are on each airport's own
 * clock, without an offset.
 */
const itinerarySchema = z.object({
	price: z.number().positive(),
	outbound: legSchema,
	inbound: legSchema.nullish().catch(undefined),
	baggage: z.object({
		personalItem: z.number().int(),
		cabinBag: z.number().int(),
		checkedBag: z.number().int(),
	}).nullish().catch(undefined),
})

/** What `search-flight` puts in `structuredContent` when it searched. A price without its currency is not read. */
export const kiwiAnswerSchema = z.object({
	currency: z.string().regex(/^[A-Z]{3}$/),
	itineraries: z.array(z.unknown()),
})

/** Set instead when Kiwi could not search, such as for a place it does not know. */
const kiwiRefusalSchema = z.object({
	error: z.string().min(1),
})

/** One JSON-RPC answer to `tools/call`. */
const rpcSchema = z.object({
	result: z.object({
		isError: z.boolean().optional(),
		structuredContent: z.unknown(),
	}).optional(),
	error: z.object({
		message: z.string(),
	}).optional(),
})

export interface FlightLeg {
	from: string
	to: string
	/** Local time at the airport, `YYYY-MM-DDTHH:MM`. */
	departs: string
	arrives: string
	minutes: number
	stops: number
	/** Airline and number of each flight, such as "Ryanair FR1142". */
	flights: string[]
}

export interface FlightOffer {
	/** For all travelers together, in `currency`. */
	price: number
	currency: string
	outbound: FlightLeg
	inbound?: FlightLeg
	/** Bags included for all travelers together, as Kiwi counts them. */
	bags?: { personal: number, cabin: number, checked: number }
	/** Who had this price and when it was read. Fares change; this is no hold. */
	seen: string
}

export interface Flights {
	offers: FlightOffer[]
	source: string
	retrievedAt: string
}

export interface FlightSearch {
	/** IATA code, city or airport name, such as `BER` or "Berlin". */
	from: string
	to: string
	/** `YYYY-MM-DD`. */
	departs: string
	/** `YYYY-MM-DD`. Leave out for one way. */
	returns?: string
	adults: number
	currency?: string
}

/** `YYYY-MM-DD` as Kiwi wants it, `DD/MM/YYYY`. */
function kiwiDate(day: string): string {
	const [year, month, date] = day.split('-')
	return `${date}/${month}/${year}`
}

function toLeg(leg: z.infer<typeof legSchema>): FlightLeg {
	return {
		from: leg.from,
		to: leg.to,
		departs: leg.departureTime.slice(0, 16),
		arrives: leg.arrivalTime.slice(0, 16),
		minutes: Math.round(leg.durationSeconds / 60),
		stops: leg.stops,
		flights: leg.segments.map(segment => [segment.carrierName, segment.flightNumber].filter(Boolean).join(' ')).filter(Boolean),
	}
}

/** The offers of an answer, cheapest first. An itinerary that does not read is left out on its own. */
export function toOffers(answer: z.infer<typeof kiwiAnswerSchema>, retrievedAt: string): FlightOffer[] {
	const { currency } = answer
	const seen = `Kiwi.com, read ${retrievedAt.slice(0, 16).replace('T', ' ')} UTC`
	return answer.itineraries
		.flatMap((item) => {
			const parsed = itinerarySchema.safeParse(item)
			if (!parsed.success)
				return []
			const { price, outbound, inbound, baggage } = parsed.data
			return [
				{
					price,
					currency,
					outbound: toLeg(outbound),
					...(inbound && {
						inbound: toLeg(inbound),
					}),
					...(baggage && {
						bags: { personal: baggage.personalItem, cabin: baggage.cabinBag, checked: baggage.checkedBag },
					}),
					seen,
				},
			]
		})
		.sort((a, b) => a.price - b.price)
		.slice(0, MAX_OFFERS)
}

/** The JSON-RPC message in an answer that came as server-sent events or as plain JSON. */
function rpcBody(text: string): unknown {
	const data = text.split('\n').filter(line => line.startsWith('data:')).map(line => line.slice(5).trim())
	try {
		return JSON.parse(data.length > 0
			? data.join('')
			: text)
	}
	catch {
		return undefined
	}
}

/**
 * Flights between two places on given days, with prices Kiwi.com shows now.
 * Kiwi's booking links are left out: the fleet gives none. Asked through Kiwi's public MCP server with a plain
 * HTTP request, no key. Kept an hour: a fare changes, and every offer says
 * when it was read.
 */
export async function searchFlights({ from, to, departs, returns, adults, currency = 'EUR' }: FlightSearch): Promise<Flights> {
	const args = {
		flyFrom: from.trim(),
		flyTo: to.trim(),
		departureDate: kiwiDate(departs),
		...(returns && {
			returnDate: kiwiDate(returns),
		}),
		adults,
		currency: currency.toUpperCase(),
		locale: 'en',
	}
	// v2: answers kept before booking links were left out are never read again.
	return lookups.cached('kiwi', `offers-v2:${JSON.stringify(args)}`, HOUR_MS, async () => {
		const res = await fetch(KIWI_MCP, {
			method: 'POST',
			headers: {
				'Content-Type': 'application/json',
				'Accept': 'application/json, text/event-stream',
				'User-Agent': contactAgent(),
			},
			body: JSON.stringify({
				jsonrpc: '2.0',
				id: 1,
				method: 'tools/call',
				params: { name: 'search-flight', arguments: args },
			}),
			signal: AbortSignal.timeout(30_000),
		})
		if (!res.ok)
			throw httpFailure('kiwi', res.status, `Kiwi.com request failed (${res.status})`)
		// Checked before it is stored. Only the fields above are kept.
		const rpc = rpcSchema.safeParse(rpcBody(await res.text()))
		const content = rpc.data?.result?.structuredContent
		// Kiwi's own words, such as a place it does not know. Not stored.
		const refusal = kiwiRefusalSchema.safeParse(content)
		if (rpc.success && refusal.success)
			throw new Error(`Kiwi.com could not search: ${refusal.data.error}`)
		const answer = kiwiAnswerSchema.safeParse(content)
		if (!rpc.success || rpc.data.error || rpc.data.result?.isError || !answer.success)
			throw new LookupError('upstream-invalid', 'kiwi', 'Kiwi.com gave an answer that cannot be read')
		const retrievedAt = new Date().toISOString()
		const offers = toOffers(answer.data, retrievedAt)
		// Flights were found but none reads: a changed answer, not "no flights".
		if (answer.data.itineraries.length > 0 && offers.length === 0)
			throw new LookupError('upstream-invalid', 'kiwi', 'Kiwi.com gave an answer that cannot be read')
		return {
			offers,
			source: 'Kiwi.com',
			retrievedAt,
		}
	})
}
