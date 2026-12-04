import process from 'node:process'
import { z } from 'zod'
import { DAY_MS, httpFailure, LookupError, lookups } from '../cache'

/** The most fares one answer holds. */
const MAX_FARES = 10

/**
 * The fields read from Travelpayouts' "latest prices" answer
 * (`/v2/prices/latest`), as its reference documents them. Not read live: no
 * token on 2026-12-04. A token is all it needs; signing up is free.
 */
export const faresSchema = z.object({
	success: z.literal(true),
	data: z.array(z.object({
		origin: z.string(),
		destination: z.string(),
		depart_date: z.iso.date(),
		return_date: z.iso.date().nullish().catch(undefined),
		number_of_changes: z.number().int().min(0),
		value: z.number().positive(),
		found_at: z.string().refine(text => !Number.isNaN(Date.parse(text))),
	})),
})

export interface Fare {
	from: string
	to: string
	/** The day of departure, and of the flight back for a return fare. */
	departs: string
	returns?: string
	price: number
	currency: 'EUR'
	/** How many changes on the way. */
	changes: number
	/** When someone's search found this price. It may be gone since. */
	foundAt: string
	/** Always true: a price from a cache of other people's searches, never an offer. */
	indicative: true
}

export interface Fares {
	fares: Fare[]
	source: string
	retrievedAt: string
}

export interface FareSearch {
	/** IATA code of the city or airport of departure, such as `BER`. */
	from: string
	to: string
	/** The month of departure, `YYYY-MM`. */
	month: string
	oneWay?: boolean
}

/** The fares of an answer, cheapest first. */
export function toFares(answer: z.infer<typeof faresSchema>): Fare[] {
	return answer.data
		.map((fare): Fare => ({
			from: fare.origin,
			to: fare.destination,
			departs: fare.depart_date,
			...(fare.return_date && { returns: fare.return_date }),
			price: fare.value,
			currency: 'EUR',
			changes: fare.number_of_changes,
			foundAt: new Date(fare.found_at).toISOString(),
			indicative: true,
		}))
		.sort((a, b) => a.price - b.price)
		.slice(0, MAX_FARES)
}

/**
 * What a flight between two cities cost in a month, from Travelpayouts'
 * cache of prices that Aviasales users found in the last two days. Needs
 * `TRAVELPAYOUTS_TOKEN`. Every fare is indicative: it shows what the route
 * tends to cost, not what can be booked now.
 */
export async function indicativeFares({ from, to, month, oneWay = false }: FareSearch): Promise<Fares> {
	const token = process.env.TRAVELPAYOUTS_TOKEN
	if (!token)
		throw new LookupError('not-configured', 'travelpayouts', 'TRAVELPAYOUTS_TOKEN is not set')
	const question = new URLSearchParams({
		origin: from.toUpperCase(),
		destination: to.toUpperCase(),
		beginning_of_period: `${month}-01`,
		period_type: 'month',
		one_way: String(oneWay),
		currency: 'eur',
		sorting: 'price',
		show_to_affiliates: 'false',
		limit: '30',
	}).toString()
	// Travelpayouts asks for a day of caching on our side.
	return lookups.cached('travelpayouts', question, DAY_MS, async () => {
		const res = await fetch(`https://api.travelpayouts.com/v2/prices/latest?${question}`, {
			headers: { 'X-Access-Token': token },
			signal: AbortSignal.timeout(15_000),
		})
		if (!res.ok)
			throw httpFailure('travelpayouts', res.status, `Travelpayouts request failed (${res.status})`)
		// Checked before it is stored. Only the fields above are kept.
		const body = faresSchema.safeParse(await res.json().catch(() => undefined))
		if (!body.success)
			throw new LookupError('upstream-invalid', 'travelpayouts', 'Travelpayouts gave an answer that cannot be read')
		return {
			fares: toFares(body.data),
			source: 'Travelpayouts (prices Aviasales users found)',
			retrievedAt: new Date().toISOString(),
		}
	})
}
