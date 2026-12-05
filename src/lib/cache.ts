import type { Client } from '@libsql/client'
import { database } from './db'

/**
 * The most requests a day this app sends each outside provider, kept under
 * what their free plans allow. A provider not listed here is not limited.
 */
export const DAILY_LIMITS: Record<string, number> = {
	// Free plan: 3,000 credits a day. A search for 40 places costs two.
	'geoapify': 1400,
	// Free plan: 500 matrix requests a day.
	'ors-matrix': 400,
	// Fair use, no key.
	'open-meteo': 5000,
	'wikivoyage': 2000,
}

export const HOUR_MS = 60 * 60 * 1000
export const DAY_MS = 24 * HOUR_MS
/** How long an answer that ran out is kept, to fall back on when its provider fails. */
const KEEP_STALE_MS = 30 * DAY_MS

/** Thrown when a provider's requests for today are used up and nothing is stored to answer from. */
export class QuotaReached extends Error {
	constructor(provider: string) {
		super(`Today's free requests to ${provider} are used up. Try again tomorrow.`)
	}
}

export interface LookupCache {
	/**
	 * Answer from the stored copy while it is fresh, otherwise ask the provider
	 * and store what it says. A stored copy that ran out is still used when
	 * the provider fails or today's requests are used up.
	 */
	cached: <T>(provider: string, key: string, maxAgeMs: number, load: () => Promise<T>) => Promise<T>
}

/** Keep provider answers in the project database, and count each provider's requests per day. */
export function createLookupCache(client: Client, limits: Record<string, number> = DAILY_LIMITS, now: () => number = Date.now): LookupCache {
	let ready: Promise<unknown> | undefined
	const tables = (): Promise<unknown> => ready ??= client.batch([
		'CREATE TABLE IF NOT EXISTS lookup_cache (provider TEXT NOT NULL, key TEXT NOT NULL, data TEXT NOT NULL, expires_at INTEGER NOT NULL, PRIMARY KEY (provider, key))',
		'CREATE TABLE IF NOT EXISTS provider_calls (provider TEXT NOT NULL, day TEXT NOT NULL, calls INTEGER NOT NULL, PRIMARY KEY (provider, day))',
	], 'write').catch((error: unknown) => {
		ready = undefined
		throw error
	})

	/** Count one request. False when today's are used up. */
	async function spend(provider: string): Promise<boolean> {
		const limit = limits[provider]
		if (limit === undefined)
			return true
		if (limit <= 0)
			return false
		const { rows } = await client.execute({
			sql: 'INSERT INTO provider_calls (provider, day, calls) VALUES (?, ?, 1) ON CONFLICT (provider, day) DO UPDATE SET calls = calls + 1 WHERE calls < ? RETURNING calls',
			args: [
				provider,
				new Date(now()).toISOString().slice(0, 10),
				limit,
			],
		})
		return rows.length > 0
	}

	/** Once a day, drop answers that ran out a month ago and counts of past weeks. */
	let tidiedAt = 0
	function tidy(): void {
		if (now() - tidiedAt < DAY_MS)
			return
		tidiedAt = now()
		client.batch([
			{
				sql: 'DELETE FROM lookup_cache WHERE expires_at < ?',
				args: [now() - KEEP_STALE_MS],
			},
			{
				sql: 'DELETE FROM provider_calls WHERE day < ?',
				args: [
					new Date(now() - 7 * DAY_MS).toISOString().slice(0, 10),
				],
			},
		], 'write').catch(() => {
			// Tried again on the next lookup.
			tidiedAt = 0
		})
	}

	return {
		async cached<T>(provider: string, key: string, maxAgeMs: number, load: () => Promise<T>): Promise<T> {
			await tables()
			tidy()
			const { rows } = await client.execute({
				sql: 'SELECT data, expires_at FROM lookup_cache WHERE provider = ? AND key = ?',
				args: [provider, key],
			})
			const stored = rows[0]
			if (stored && Number(stored.expires_at) > now())
				return JSON.parse(String(stored.data)) as T

			if (!await spend(provider)) {
				if (stored)
					return JSON.parse(String(stored.data)) as T
				throw new QuotaReached(provider)
			}
			let fresh: T
			try {
				// `fetch` throws this when the connection fails, which often works the
				// second time. The second try is a request too, and is counted.
				fresh = await load().catch(async (error: unknown) => {
					if (error instanceof TypeError && error.message === 'fetch failed' && await spend(provider))
						return load()
					throw error
				})
			}
			catch (error) {
				if (stored)
					return JSON.parse(String(stored.data)) as T
				throw error
			}
			await client.execute({
				sql: 'INSERT INTO lookup_cache (provider, key, data, expires_at) VALUES (?, ?, ?, ?) ON CONFLICT (provider, key) DO UPDATE SET data = excluded.data, expires_at = excluded.expires_at',
				args: [
					provider,
					key,
					JSON.stringify(fresh),
					now() + maxAgeMs,
				],
			})
			return fresh
		},
	}
}

/** The cache every provider lookup of this app goes through. */
export const lookups = createLookupCache(database)
