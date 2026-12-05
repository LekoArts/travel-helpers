import type { Client } from '@libsql/client'
import type { CountryCode } from './country-list'
import process from 'node:process'
import { createClient } from '@libsql/client'
import { z } from 'zod'
import { LookupError } from '../cache'
import { databaseConfig } from '../db'
import { fetchJson } from './lookup'

/** The facts about a country a traveler asks for. */
export interface CountryInfo {
	code: string
	name: string
	officialName: string
	capitals: string[]
	region: string
	subregion: string
	currencies: { code: string, name: string, symbol: string }[]
	languages: string[]
	timezones: string[]
	callingCodes: string[]
	drivingSide: string
	measurementSystem: string
	startOfWeek: string
	population: number
	/** ISO 3166-1 alpha-3 codes of the neighbouring countries. */
	borders: string[]
}

/** Where the downloaded countries are kept between lookups. */
export interface CountryStore {
	/** When the countries were last downloaded, in epoch milliseconds, or null if never. */
	fetchedAt: () => Promise<number | null>
	get: (code: string) => Promise<CountryInfo | null>
	/** Replace everything stored with a fresh download. */
	replaceAll: (countries: CountryInfo[], fetchedAt: number) => Promise<void>
}

export interface CountryLookupOptions {
	store: CountryStore
	fetchAll: () => Promise<CountryInfo[]>
	now?: () => number
}

/** Country facts rarely change, so one download serves a month of lookups. */
export const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000
/** After a failed download, wait this long before spending another request. */
export const RETRY_AFTER_MS = 60 * 60 * 1000

const API_URL = 'https://api.restcountries.com/countries/v5'
/** The largest page the free plan allows, so all ~250 countries take 3 requests. */
const PAGE_SIZE = 100
const FIELDS = [
	'names.common',
	'names.official',
	'codes.alpha_2',
	'capitals',
	'region',
	'subregion',
	'currencies',
	'languages',
	'timezones',
	'calling_codes',
	'cars.driving_side',
	'units.measurement_system',
	'date.start_of_week',
	'population',
	'borders',
].join(',')

const ApiCountrySchema = z.object({
	names: z.object({
		common: z.string().optional(),
		official: z.string().optional(),
	}).optional(),
	codes: z.object({
		alpha_2: z.string().optional(),
	}).optional(),
	capitals: z.array(z.object({
		name: z.string(),
	})).optional(),
	region: z.string().optional(),
	subregion: z.string().optional(),
	currencies: z.array(z.object({
		code: z.string(),
		name: z.string(),
		symbol: z.string(),
	})).optional(),
	languages: z.array(z.object({
		name: z.string(),
	})).optional(),
	timezones: z.array(z.string()).optional(),
	calling_codes: z.array(z.string()).optional(),
	cars: z.object({
		driving_side: z.string().optional(),
	}).optional(),
	units: z.object({
		measurement_system: z.string().optional(),
	}).optional(),
	date: z.object({
		start_of_week: z.string().optional(),
	}).optional(),
	population: z.number().optional(),
	borders: z.array(z.string()).optional(),
})

type ApiCountry = z.infer<typeof ApiCountrySchema>

const ApiPageSchema = z.object({
	data: z.object({
		objects: z.array(ApiCountrySchema),
		meta: z.object({
			more: z.boolean(),
		}),
	}),
})

function toCountryInfo(country: ApiCountry): CountryInfo {
	return {
		code: country.codes?.alpha_2 ?? '',
		name: country.names?.common ?? '',
		officialName: country.names?.official ?? '',
		capitals: (country.capitals ?? []).map(capital => capital.name),
		region: country.region ?? '',
		subregion: country.subregion ?? '',
		currencies: (country.currencies ?? []).map(({ code, name, symbol }) => ({ code, name, symbol })),
		languages: (country.languages ?? []).map(language => language.name),
		timezones: country.timezones ?? [],
		callingCodes: country.calling_codes ?? [],
		drivingSide: country.cars?.driving_side ?? '',
		measurementSystem: country.units?.measurement_system ?? '',
		startOfWeek: country.date?.start_of_week ?? '',
		population: country.population ?? 0,
		borders: country.borders ?? [],
	}
}

/**
 * Download every country from REST Countries, one page of 100 at a time.
 */
export async function fetchAllCountries(): Promise<CountryInfo[]> {
	const apiKey = process.env.RESTCOUNTRIES_API_KEY
	if (!apiKey) {
		throw new LookupError('not-configured', 'restcountries', 'RESTCOUNTRIES_API_KEY is not set')
	}

	const countries: CountryInfo[] = []
	let more = true
	for (let offset = 0; more; offset += PAGE_SIZE) {
		const page = await fetchJson({
			provider: 'restcountries',
			url: `${API_URL}?limit=${PAGE_SIZE}&offset=${offset}&response_fields=${FIELDS}`,
			schema: ApiPageSchema,
			init: {
				headers: { Authorization: `Bearer ${apiKey}` },
			},
			invalidMessage: 'REST Countries gave an answer that cannot be read',
		})
		countries.push(...page.data.objects.map(toCountryInfo).filter(country => country.code))
		more = page.data.meta.more && page.data.objects.length > 0
	}

	if (countries.length === 0) {
		throw new LookupError('upstream-invalid', 'restcountries', 'REST Countries returned no countries')
	}
	return countries
}

/**
 * Keep the countries in the project database, so they survive restarts and deploys.
 */
export function createDatabaseCountryStore(client: Client): CountryStore {
	let ready: Promise<unknown> | undefined
	const table = (): Promise<unknown> => ready ??= client.execute(
		'CREATE TABLE IF NOT EXISTS country_cache (code TEXT PRIMARY KEY, data TEXT NOT NULL, fetched_at INTEGER NOT NULL)',
	)

	return {
		async fetchedAt() {
			await table()
			const { rows } = await client.execute('SELECT MAX(fetched_at) AS fetched_at FROM country_cache')
			return rows[0]?.fetched_at == null
				? null
				: Number(rows[0].fetched_at)
		},
		async get(code) {
			await table()
			const { rows } = await client.execute({
				sql: 'SELECT data FROM country_cache WHERE code = ?',
				args: [code],
			})
			return rows[0]
				? JSON.parse(String(rows[0].data)) as CountryInfo
				: null
		},
		async replaceAll(countries, fetchedAt) {
			await table()
			await client.batch([
				'DELETE FROM country_cache',
				...countries.map(country => ({
					sql: 'INSERT INTO country_cache (code, data, fetched_at) VALUES (?, ?, ?)',
					args: [
						country.code,
						JSON.stringify(country),
						fetchedAt,
					],
				})),
			], 'write')
		},
	}
}

/**
 * Build a country lookup that answers from the store and downloads all countries
 * again only when the stored copy is missing or older than {@link MAX_AGE_MS}.
 * If a download fails, the stored copy keeps being used, however old.
 */
export function createCountryLookup({ store, fetchAll, now = Date.now }: CountryLookupOptions): (code: string) => Promise<CountryInfo> {
	let refreshing: Promise<void> | undefined
	let retryAt = 0

	async function refresh(): Promise<void> {
		try {
			await store.replaceAll(await fetchAll(), now())
		}
		catch (error) {
			retryAt = now() + RETRY_AFTER_MS
			throw error
		}
	}

	return async (code) => {
		const fetchedAt = await store.fetchedAt()
		const stale = fetchedAt === null || now() - fetchedAt > MAX_AGE_MS

		let failure: unknown
		if (stale && now() >= retryAt) {
			// Lookups that arrive during a download wait for it instead of starting their own.
			refreshing ??= refresh().finally(() => {
				refreshing = undefined
			})
			await refreshing.catch((error: unknown) => {
				failure = error
			})
		}

		const country = await store.get(code.toUpperCase())
		if (country) {
			return country
		}
		if (failure) {
			throw failure
		}
		throw new Error(await store.fetchedAt() === null
			? 'Country data could not be downloaded, try again later'
			: `No country data for code: ${code}`)
	}
}

let lookup: ((code: string) => Promise<CountryInfo>) | undefined

/**
 * Basic facts about a country, served from the cached copy of REST Countries.
 */
export async function getCountryInfo(countryCode: CountryCode): Promise<CountryInfo> {
	lookup ??= createCountryLookup({
		store: createDatabaseCountryStore(createClient(databaseConfig)),
		fetchAll: fetchAllCountries,
	})
	return lookup(countryCode)
}
