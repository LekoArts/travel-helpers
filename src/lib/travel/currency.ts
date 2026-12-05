import { z } from 'zod'
import { HOUR_MS } from '../cache'
import { cachedJson } from './lookup'

const PROVIDER = 'currency-api'
const MAX_AGE_MS = 12 * HOUR_MS

const ratesSchema = z.object({
	date: z.string(),
	eur: z.record(z.string(), z.number()),
})

/** How many units of each currency one euro buys, by lower-case code, and the day the rates are from. */
export async function getEuroRates(): Promise<{ date: string, eur: Record<string, number> }> {
	const { data } = await cachedJson({
		provider: PROVIDER,
		key: 'v2:eur',
		maxAgeMs: MAX_AGE_MS,
		url: 'https://latest.currency-api.pages.dev/v1/currencies/eur.json',
		schema: ratesSchema,
		invalidMessage: 'The exchange rates could not be read',
	})
	return data
}

/** How many units of one currency one euro buys. */
export async function getExchangeRateToEuro(currencyCode?: string): Promise<number> {
	if (!currencyCode)
		throw new Error('No currency code provided')

	const { eur } = await getEuroRates()
	const rate = eur[currencyCode.toLowerCase()]
	if (!rate)
		throw new Error(`No exchange rate found for currency code: ${currencyCode}`)
	return rate
}
