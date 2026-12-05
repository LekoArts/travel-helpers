import { beforeEach, describe, expect, it, vi } from 'vitest'
import { getFOContentId, getFODetails } from '../foreign-office'

vi.mock('../../db', async () => {
	const { createClient } = await import('@libsql/client')
	return {
		database: createClient({ url: ':memory:' }),
	}
})

/** Fields read from auswaertiges-amt.de/opendata/travelwarning on 2026-12-05, values trimmed. */
const warning = {
	lastModified: 1_786_000_000_000,
	effective: 1_786_000_000_000,
	title: 'Portugal',
	countryCode: 'PT',
	iso3CountryCode: 'PRT',
	countryName: 'Portugal',
	warning: false,
	partialWarning: false,
	situationWarning: false,
	situationPartWarning: false,
}

beforeEach(() => {
	vi.stubGlobal('fetch', vi.fn(async (input: string | URL) => {
		const url = new URL(String(input))
		if (url.pathname.endsWith('/travelwarning/12345')) {
			return Response.json({
				response: {
					12345: { ...warning, lastChanges: 'None', content: 'No warnings.' },
					contentList: [],
				},
			})
		}
		return Response.json({
			response: {
				12345: warning,
				67890: { ...warning, countryCode: 'ES', countryName: 'Spain' },
				meta: [],
				count: 2,
			},
		})
	}))
})

describe('travel advice', () => {
	it('finds a country id and returns its advice with when it was read', async () => {
		expect(await getFOContentId('PT')).toBe('12345')
		expect(await getFODetails('12345')).toMatchObject({
			content: 'No warnings.',
			url: 'https://www.auswaertiges-amt.de/de/12345',
			retrievedAt: expect.any(String),
		})
	})

	it('says so when the country has no advice', async () => {
		await expect(getFOContentId('DE')).rejects.toThrow('No foreign office data found for country code: DE')
	})

	it('refuses an empty answer for the id it asked for', async () => {
		vi.stubGlobal('fetch', vi.fn(async () => Response.json({ response: {} })))

		await expect(getFODetails('99999')).rejects.toThrow('The foreign office gave no advice for this country')
	})

	it('refuses an answer about a different id', async () => {
		vi.stubGlobal('fetch', vi.fn(async () => Response.json({
			response: {
				11111: { ...warning, lastChanges: 'None', content: 'Elsewhere.' },
			},
		})))

		await expect(getFODetails('22222')).rejects.toThrow('The foreign office gave no advice for this country')
	})

	it('refuses an id that is not one, before asking anyone', async () => {
		const fetchMock = vi.mocked(fetch)

		await expect(getFODetails('../../etc/passwd')).rejects.toThrow('The foreign office gave an id that cannot be read')
		expect(fetchMock).not.toHaveBeenCalled()
	})
})
