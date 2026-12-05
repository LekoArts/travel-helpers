import type { CountryInfo, CountryStore } from '../countries'
import { createClient } from '@libsql/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { LookupError } from '../../cache'
import { createCountryLookup, createDatabaseCountryStore, fetchAllCountries, MAX_AGE_MS, RETRY_AFTER_MS } from '../countries'
import firstPage from './__fixtures__/restcountries-page-1.json'
import lastPage from './__fixtures__/restcountries-page-2.json'

function country(code: string, name: string): CountryInfo {
	return {
		code,
		name,
		officialName: name,
		capitals: [],
		region: '',
		subregion: '',
		currencies: [],
		languages: [],
		timezones: [],
		callingCodes: [],
		drivingSide: 'right',
		measurementSystem: 'metric',
		startOfWeek: 'monday',
		population: 0,
		borders: [],
	}
}

const japan = country('JP', 'Japan')
const portugal = country('PT', 'Portugal')

function memoryStore(): CountryStore {
	return createDatabaseCountryStore(createClient({ url: ':memory:' }))
}

describe('createCountryLookup', () => {
	it('downloads once and answers every later lookup from the store', async () => {
		const fetchAll = vi.fn(async () => [japan, portugal])
		const lookup = createCountryLookup({
			store: memoryStore(),
			fetchAll,
		})

		expect(await lookup('JP')).toEqual(japan)
		expect(await lookup('pt')).toEqual(portugal)
		expect(await lookup('JP')).toEqual(japan)
		expect(fetchAll).toHaveBeenCalledTimes(1)
	})

	it('keeps the stored copy across restarts', async () => {
		const store = memoryStore()
		const fetchAll = vi.fn(async () => [japan])
		await createCountryLookup({ store, fetchAll })('JP')

		expect(await createCountryLookup({ store, fetchAll })('JP')).toEqual(japan)
		expect(fetchAll).toHaveBeenCalledTimes(1)
	})

	it('shares one download between lookups that arrive together', async () => {
		const fetchAll = vi.fn(async () => [japan, portugal])
		const lookup = createCountryLookup({
			store: memoryStore(),
			fetchAll,
		})

		expect(await Promise.all([
			lookup('JP'),
			lookup('PT'),
		])).toEqual([japan, portugal])
		expect(fetchAll).toHaveBeenCalledTimes(1)
	})

	it('downloads again once the stored copy is older than the maximum age', async () => {
		let now = 1_000
		const fetchAll = vi.fn(async () => [japan])
		const lookup = createCountryLookup({
			store: memoryStore(),
			fetchAll,
			now: () => now,
		})
		await lookup('JP')

		now += MAX_AGE_MS
		await lookup('JP')
		expect(fetchAll).toHaveBeenCalledTimes(1)

		now += 1
		fetchAll.mockResolvedValueOnce([
			country('JP', 'Nippon'),
		])
		expect((await lookup('JP')).name).toBe('Nippon')
		expect(fetchAll).toHaveBeenCalledTimes(2)
	})

	it('serves the old copy when a refresh fails and waits before retrying', async () => {
		let now = 1_000
		const fetchAll = vi.fn(async () => [japan])
		const lookup = createCountryLookup({
			store: memoryStore(),
			fetchAll,
			now: () => now,
		})
		await lookup('JP')

		now += MAX_AGE_MS + 1
		fetchAll.mockRejectedValue(new Error('quota used up'))
		expect(await lookup('JP')).toEqual(japan)
		expect(await lookup('JP')).toEqual(japan)
		expect(fetchAll).toHaveBeenCalledTimes(2)

		now += RETRY_AFTER_MS
		await lookup('JP')
		expect(fetchAll).toHaveBeenCalledTimes(3)
	})

	it('reports the download error when nothing is stored yet', async () => {
		const fetchAll = vi.fn(async (): Promise<CountryInfo[]> => {
			throw new Error('quota used up')
		})
		const lookup = createCountryLookup({
			store: memoryStore(),
			fetchAll,
		})

		await expect(lookup('JP')).rejects.toThrow('quota used up')
		await expect(lookup('JP')).rejects.toThrow('try again later')
		expect(fetchAll).toHaveBeenCalledTimes(1)
	})

	it('does not download again for a code the data does not have', async () => {
		const fetchAll = vi.fn(async () => [japan])
		const lookup = createCountryLookup({
			store: memoryStore(),
			fetchAll,
		})

		await expect(lookup('AQ')).rejects.toThrow('No country data for code: AQ')
		await expect(lookup('AQ')).rejects.toThrow('No country data for code: AQ')
		expect(fetchAll).toHaveBeenCalledTimes(1)
	})
})

describe('fetchAllCountries', () => {
	afterEach(() => {
		vi.unstubAllGlobals()
		vi.unstubAllEnvs()
	})

	it('reads every page, sends the key and drops entries without a country code', async () => {
		vi.stubEnv('RESTCOUNTRIES_API_KEY', 'test-key')
		const asked: { url: URL, authorization: string | null }[] = []
		vi.stubGlobal('fetch', vi.fn(async (input: URL | string, init?: RequestInit) => {
			const url = new URL(input)
			asked.push({
				url,
				authorization: new Headers(init?.headers).get('authorization'),
			})
			return new Response(JSON.stringify(asked.length === 1
				? firstPage
				: lastPage))
		}))

		const countries = await fetchAllCountries()

		expect(countries.map(({ code }) => code)).toEqual(['AF', 'AX'])
		expect(countries[0]).toMatchObject({
			code: 'AF',
			name: 'Afghanistan',
			officialName: 'Islamic Republic of Afghanistan',
			capitals: ['Kabul'],
			region: 'Asia',
			subregion: 'Southern Asia',
			currencies: [
				{ code: 'AFN', name: 'Afghan afghani', symbol: '؋' },
			],
			languages: ['Dari', 'Pashto', 'Turkmen'],
			timezones: ['UTC+04:30'],
			callingCodes: ['93'],
			drivingSide: 'right',
			measurementSystem: 'metric',
			startOfWeek: 'monday',
			population: 43_844_000,
			borders: [
				'IRN',
				'PAK',
				'TKM',
				'UZB',
				'TJK',
				'CHN',
			],
		})
		expect(asked.map(({ url }) => url.searchParams.get('offset'))).toEqual(['0', '100'])
		expect(asked.every(({ authorization }) => authorization === 'Bearer test-key')).toBe(true)
	})

	it('rejects an answer that does not match the country shape', async () => {
		vi.stubEnv('RESTCOUNTRIES_API_KEY', 'test-key')
		vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({
			data: {
				objects: {},
				meta: { more: false },
			},
		}))))

		await expect(fetchAllCountries()).rejects.toMatchObject({
			kind: 'upstream-invalid',
			provider: 'restcountries',
		})
	})

	it('rejects an empty download', async () => {
		vi.stubEnv('RESTCOUNTRIES_API_KEY', 'test-key')
		vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({
			data: {
				objects: [],
				meta: { more: false },
			},
		}))))

		await expect(fetchAllCountries()).rejects.toMatchObject({
			kind: 'upstream-invalid',
			provider: 'restcountries',
		})
	})

	it('names a missing key instead of making a request', async () => {
		vi.stubEnv('RESTCOUNTRIES_API_KEY', '')
		const network = vi.fn()
		vi.stubGlobal('fetch', network)

		await expect(fetchAllCountries()).rejects.toBeInstanceOf(LookupError)
		await expect(fetchAllCountries()).rejects.toMatchObject({
			kind: 'not-configured',
			provider: 'restcountries',
		})
		expect(network).not.toHaveBeenCalled()
	})
})
