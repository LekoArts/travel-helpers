import type { Client } from '@libsql/client'
import { createObservabilityContext, resolveCurrentSpan, SpanType } from '@mastra/core/observability'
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
	// Reference data, free and without a key.
	'wikipedia': 500,
	'nager': 200,
	'feiertage': 200,
	'currency-api': 100,
	// Travel advice, asked again every fifteen minutes at most.
	'auswaertiges-amt': 200,
	// Community servers without a key, asked only when the first source cannot answer.
	'valhalla': 200,
	'photon': 500,
	// Public transport timetables, run by volunteers: keep it low.
	'transitous': 300,
	// Opening hours of one named stop. The public server is often busy, so a miss is expected.
	'nominatim': 200,
	// How many Wikipedia editions write about a place. One question covers a whole search.
	'wikidata': 200,
	// Google Places, see `place-details.ts`. Finding a place's id is free.
	'google-place-ids': 200,
	// Billed past a free allowance each; `place-details.ts` also caps their month.
	// The second is asked only when the first is used up.
	'google-place-details': 150,
	'google-places': 50,
	// Kakao Map, for South Korea, see `kakao.ts`. Free: 100,000 place searches of each kind and 1,000 routes a day.
	'kakao-keyword': 1000,
	'kakao-category': 1000,
	'kakao-transit': 300,
	// Ticketmaster's free key allows 5,000 a day.
	'ticketmaster': 1000,
	// Google Flights through SerpApi. 250 free searches a month for the whole key; `flights.ts` caps the month.
	'serpapi-flights': 20,
	// Natural hazards, both public and without a key. GDACS is one answer for the whole world.
	'gdacs': 200,
	'usgs': 500,
}

export const HOUR_MS = 60 * 60 * 1000
export const DAY_MS = 24 * HOUR_MS
/** How long an answer that ran out is kept, to fall back on when its provider fails. */
const KEEP_STALE_MS = 30 * DAY_MS

/**
 * Why a lookup gave no answer:
 * - `not-configured`: the provider's key is not set;
 * - `unsupported-region`: the provider has no data for the place or date;
 * - `quota`: this app's cap or the provider's own limit is used up;
 * - `timeout`: no answer in time;
 * - `upstream-invalid`: an answer that is not in the expected shape;
 * - `transient`: the provider cannot be reached or is failing right now.
 */
export type LookupFailure = 'not-configured' | 'unsupported-region' | 'quota' | 'timeout' | 'upstream-invalid' | 'transient'

/** A lookup that failed for a reason code can act on. `explain()` in `travel/errors.ts` words it for a traveler. */
export class LookupError extends Error {
	constructor(readonly kind: LookupFailure, readonly provider: string, message = `${provider}: ${kind}`, options?: ErrorOptions) {
		super(message, options)
		this.name = 'LookupError'
	}
}

/** Thrown when a provider's requests for the day or the month are used up and nothing is stored to answer from. */
export class QuotaReached extends LookupError {
	constructor(provider: string, readonly period: 'day' | 'month' = 'day') {
		super('quota', provider, period === 'day'
			? `Today's free requests to ${provider} are used up. Try again tomorrow.`
			: `This month's free requests to ${provider} are used up.`)
		this.name = 'QuotaReached'
	}
}

/** The failure behind a response that is not ok: a limit, a provider in trouble, or a request it refused. */
export function httpFailure(provider: string, status: number, message: string): Error {
	if (status === 429)
		return new LookupError('quota', provider, message)
	if (status === 408 || status >= 500)
		return new LookupError('transient', provider, message)
	return new Error(message)
}

/** Name a failed request: a timeout that ran out, or a connection that failed. Anything else stays as it is. */
export function namedFailure(error: unknown, provider: string): unknown {
	if (error instanceof LookupError || !(error instanceof Error))
		return error
	if (error.name === 'TimeoutError')
		return new LookupError('timeout', provider, error.message, { cause: error })
	if (error instanceof TypeError && error.message === 'fetch failed')
		return new LookupError('transient', provider, error.message, { cause: error })
	return error
}

/** The longest a request waits for its provider's turn before it counts as timed out. */
const TURN_WAIT_MS = 30_000

export interface LookupOptions {
	/** The most requests in one UTC month, counted next to the provider's daily limit. */
	monthlyCap?: number
	/** False for an answer the provider forbids keeping: requests are counted, nothing is stored or read back. */
	store?: boolean
	/**
	 * The least time between two requests to the provider, kept through the
	 * project database so that it holds across every server, such as the two
	 * that run during a deploy.
	 */
	apartMs?: number
}

/**
 * What a lookup did, as its trace span and metric show it. `cached`: a fresh
 * stored answer. `fresh`: asked the provider. `stale`: an old stored answer,
 * because the provider failed or its requests were used up. `shared`: waited
 * for the same lookup another caller had started. `failed`: no answer.
 */
type Outcome = 'cached' | 'fresh' | 'stale' | 'shared' | 'failed'

interface Seen {
	outcome: Outcome
	/** The connection failed and the request was sent again. */
	retried?: boolean
	/** Time spent waiting for the provider's turn. */
	waitedMs?: number
}

export interface LookupCache {
	/**
	 * Answer from the stored copy while it is fresh, otherwise ask the provider
	 * and store what it says. A stored copy that ran out is still used when
	 * the provider fails or its requests are used up. Callers that ask for the
	 * same key at the same moment share one request.
	 */
	cached: <T>(provider: string, key: string, maxAgeMs: number, load: () => Promise<T>, options?: LookupOptions) => Promise<T>
}

/** Keep provider answers in the project database, and count each provider's requests per day. */
export function createLookupCache(client: Client, limits: Record<string, number> = DAILY_LIMITS, now: () => number = Date.now): LookupCache {
	let ready: Promise<unknown> | undefined
	const tables = (): Promise<unknown> => ready ??= client.batch([
		'CREATE TABLE IF NOT EXISTS lookup_cache (provider TEXT NOT NULL, key TEXT NOT NULL, data TEXT NOT NULL, expires_at INTEGER NOT NULL, PRIMARY KEY (provider, key))',
		'CREATE INDEX IF NOT EXISTS lookup_cache_expires ON lookup_cache (expires_at)',
		'CREATE TABLE IF NOT EXISTS provider_calls (provider TEXT NOT NULL, day TEXT NOT NULL, calls INTEGER NOT NULL, PRIMARY KEY (provider, day))',
		'CREATE TABLE IF NOT EXISTS provider_turns (provider TEXT PRIMARY KEY, next_at INTEGER NOT NULL)',
	], 'write').catch((error: unknown) => {
		ready = undefined
		throw error
	})

	/** Count one request in a period, a day as `2027-03-01` or a month as `2027-03`. False when the period is used up. */
	async function count(provider: string, period: string, limit: number): Promise<boolean> {
		if (limit <= 0)
			return false
		const { rows } = await client.execute({
			sql: 'INSERT INTO provider_calls (provider, day, calls) VALUES (?, ?, 1) ON CONFLICT (provider, day) DO UPDATE SET calls = calls + 1 WHERE calls < ? RETURNING calls',
			args: [provider, period, limit],
		})
		return rows.length > 0
	}

	/**
	 * Count one request. Says which period is used up when one is. The month
	 * is counted first: a request refused for the day then still counts
	 * against the month, which errs on the side of asking less.
	 */
	async function spend(provider: string, monthlyCap?: number): Promise<'day' | 'month' | undefined> {
		const today = new Date(now()).toISOString().slice(0, 10)
		if (monthlyCap !== undefined && !await count(provider, today.slice(0, 7), monthlyCap))
			return 'month'
		const limit = limits[provider]
		if (limit !== undefined && !await count(provider, today, limit))
			return 'day'
		return undefined
	}

	/**
	 * Wait for the provider's next turn and take it. A conditional update gives
	 * the turn to one caller only, on whichever server it runs; the others wait
	 * for the time the turn was given until and try again. A turn is held half
	 * a pause longer than the pause, and its taker must start within that half:
	 * a database that answers later than that loses the turn, so a request
	 * that starts late cannot come too close to the next one.
	 */
	async function turn(provider: string, apartMs: number): Promise<void> {
		const graceMs = Math.ceil(apartMs / 2)
		await client.execute({
			sql: 'INSERT OR IGNORE INTO provider_turns (provider, next_at) VALUES (?, 0)',
			args: [provider],
		})
		const giveUpAt = Date.now() + TURN_WAIT_MS
		for (;;) {
			const at = Date.now()
			if (at > giveUpAt)
				throw new LookupError('timeout', provider, `No turn to ask ${provider} came within ${TURN_WAIT_MS / 1000} s`)
			const { rows } = await client.execute({
				sql: 'UPDATE provider_turns SET next_at = ? WHERE provider = ? AND next_at <= ? RETURNING next_at',
				args: [at + graceMs + apartMs, provider, at],
			})
			if (rows.length > 0 && Date.now() - at <= graceMs)
				return
			if (rows.length > 0)
				continue
			const { rows: [taken] } = await client.execute({
				sql: 'SELECT next_at FROM provider_turns WHERE provider = ?',
				args: [provider],
			})
			const wait = Math.min(apartMs, Math.max(1, Number(taken?.next_at ?? 0) - at))
			await new Promise(resolve => setTimeout(resolve, wait))
		}
	}

	/** Once a day, drop answers that ran out a month ago, and counts of past weeks and past months. */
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
				// A day's count is ten characters long, a month's seven.
				sql: 'DELETE FROM provider_calls WHERE (length(day) = 10 AND day < ?) OR (length(day) = 7 AND day < ?)',
				args: [
					new Date(now() - 7 * DAY_MS).toISOString().slice(0, 10),
					new Date(now() - 62 * DAY_MS).toISOString().slice(0, 7),
				],
			},
		], 'write').catch(() => {
			// Tried again on the next lookup.
			tidiedAt = 0
		})
	}

	async function lookUp<T>(provider: string, key: string, maxAgeMs: number, loadNow: () => Promise<T>, { monthlyCap, store = true, apartMs = 0 }: LookupOptions, seen: Seen): Promise<T> {
		const load = async (): Promise<T> => {
			if (apartMs > 0) {
				const waiting = Date.now()
				await turn(provider, apartMs)
				seen.waitedMs = (seen.waitedMs ?? 0) + Date.now() - waiting
			}
			return loadNow()
		}
		await tables()
		tidy()
		const stored = store
			? (await client.execute({
					sql: 'SELECT data, expires_at FROM lookup_cache WHERE provider = ? AND key = ?',
					args: [provider, key],
				})).rows[0]
			: undefined
		if (stored && Number(stored.expires_at) > now()) {
			seen.outcome = 'cached'
			return JSON.parse(String(stored.data)) as T
		}

		const usedUp = await spend(provider, monthlyCap)
		if (usedUp) {
			if (stored) {
				seen.outcome = 'stale'
				return JSON.parse(String(stored.data)) as T
			}
			throw new QuotaReached(provider, usedUp)
		}
		let fresh: T
		try {
			// `fetch` throws this when the connection fails, which often works the
			// second time. The second try is a request too, and is counted.
			fresh = await load().catch(async (error: unknown) => {
				if (error instanceof TypeError && error.message === 'fetch failed' && !await spend(provider, monthlyCap)) {
					seen.retried = true
					return load()
				}
				throw error
			})
		}
		catch (error) {
			// A key taken away or refused is said as it is, not hidden behind an old answer.
			if (stored && !(error instanceof LookupError && error.kind === 'not-configured')) {
				seen.outcome = 'stale'
				return JSON.parse(String(stored.data)) as T
			}
			throw namedFailure(error, provider)
		}
		if (store) {
			await client.execute({
				sql: 'INSERT INTO lookup_cache (provider, key, data, expires_at) VALUES (?, ?, ?, ?) ON CONFLICT (provider, key) DO UPDATE SET data = excluded.data, expires_at = excluded.expires_at',
				args: [
					provider,
					key,
					JSON.stringify(fresh),
					now() + maxAgeMs,
				],
			})
		}
		return fresh
	}

	/** Lookups on their way, by provider and key, so a second caller waits for the first one's answer. */
	const underway = new Map<string, Promise<unknown>>()

	return {
		cached<T>(provider: string, key: string, maxAgeMs: number, load: () => Promise<T>, options: LookupOptions = {}): Promise<T> {
			const id = JSON.stringify([provider, key])
			const waiting = underway.get(id)
			if (waiting)
				return traced(provider, key, { outcome: 'shared' }, waiting as Promise<T>)
			const seen: Seen = { outcome: 'fresh' }
			const lookup = lookUp(provider, key, maxAgeMs, load, options, seen).finally(() => underway.delete(id))
			underway.set(id, lookup)
			return traced(provider, key, seen, lookup)
		},
	}
}

/**
 * Show a lookup in the trace of the tool or workflow step that asked for it,
 * with one duration metric per provider and outcome. The metric names the
 * provider `lookup`: `provider` is the platform's own field for a model's
 * maker, so a label of that name cannot be grouped by. The span carries the
 * cache key, which never holds a credential, but never the answer: some
 * providers forbid keeping what they say.
 * Outside a traced run nothing is recorded.
 */
function traced<T>(provider: string, key: string, seen: Seen, lookup: Promise<T>): Promise<T> {
	const span = resolveCurrentSpan()?.createChildSpan({
		type: SpanType.GENERIC,
		name: `lookup: ${provider}`,
		input: { provider, request: key },
	})
	if (!span)
		return lookup
	const started = Date.now()
	const measure = (outcome: Outcome): void =>
		createObservabilityContext({ currentSpan: span }).metrics.emit('travel_lookup_duration_ms', Date.now() - started, { lookup: provider, outcome })
	return lookup.then(
		(value) => {
			measure(seen.outcome)
			span.end({
				metadata: { provider, ...seen },
			})
			return value
		},
		(error: unknown) => {
			const failure = error instanceof LookupError
				? error.kind
				: 'other'
			measure('failed')
			span.error({
				error: error instanceof Error
					? error
					: new Error(String(error)),
				metadata: {
					provider,
					...seen,
					outcome: 'failed',
					failure,
				},
			})
			throw error
		},
	)
}

/** The cache every provider lookup of this app goes through. */
export const lookups = createLookupCache(database)
