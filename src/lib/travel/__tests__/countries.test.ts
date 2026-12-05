import type { CountryInfo, CountryStore } from '../countries'
import { createClient } from '@libsql/client'
import { describe, expect, it, vi } from 'vitest'
import { createCountryLookup, createDatabaseCountryStore, MAX_AGE_MS, RETRY_AFTER_MS } from '../countries'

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
