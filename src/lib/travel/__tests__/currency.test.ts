import { beforeEach, describe, expect, it, vi } from 'vitest'
import { getEuroRates, getExchangeRateToEuro } from '../currency'

vi.mock('../../db', async () => {
	const { createClient } = await import('@libsql/client')
	return {
		database: createClient({ url: ':memory:' }),
	}
})

/** Read from latest.currency-api.pages.dev on 2026-12-05, trimmed to three codes. */
const rates = {
	date: '2026-12-05',
	eur: { usd: 1.08273052, gbp: 0.83330428, jpy: 174.02714397 },
}

beforeEach(() => {
	vi.stubGlobal('fetch', vi.fn(async () => Response.json(rates)))
})

describe('euro rates', () => {
	it('converts a code whatever its case', async () => {
		expect(await getExchangeRateToEuro('USD')).toBe(1.08273052)
		expect(await getExchangeRateToEuro('jpy')).toBe(174.02714397)
	})

	it('says so when the currency is unknown', async () => {
		await expect(getExchangeRateToEuro('xyz')).rejects.toThrow('No exchange rate found for currency code: xyz')
	})

	it('asks for no currency without a code', async () => {
		const fetchMock = vi.mocked(fetch)

		await expect(getExchangeRateToEuro()).rejects.toThrow('No currency code provided')
		expect(fetchMock).not.toHaveBeenCalled()
	})

	it('does not ask again while the stored rates are fresh', async () => {
		await getEuroRates()
		const fetchMock = vi.fn(async () => Response.json({ date: 1 }))
		vi.stubGlobal('fetch', fetchMock)

		expect(await getExchangeRateToEuro('usd')).toBe(1.08273052)
		expect(fetchMock).not.toHaveBeenCalled()
	})
})
