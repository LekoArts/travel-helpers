import type { Client } from '@libsql/client'
import type { CredentialStore } from '@mastra/code-sdk/auth/types'
import type { Secrets } from './secrets'
import { randomUUID } from 'node:crypto'

/** A subscription sign-in: what the provider handed out for one account. */
export interface Login {
	access: string
	refresh: string
	/** When the access token ends, in milliseconds. */
	expires: number
}

/** What went wrong, without the error object: it can carry the request that failed. */
function reason(error: unknown) {
	return error instanceof Error
		? error.message.slice(0, 200)
		: 'unknown error'
}

/** Ask for a new access token this long before the old one ends. */
const EARLY_MS = 60 * 1000
/** A started sign-in can be completed this long. */
const PENDING_MS = 10 * 60 * 1000
/** How long one server may take to swap a token before another may try. */
const CLAIM_MS = 30 * 1000
const POLL_MS = 500

export interface SubscriptionStore extends CredentialStore {
	/** Keep a sign-in that was just completed. It replaces the one before. */
	save: (provider: string, login: Login) => Promise<void>
	/** When the kept access token ends, or nothing when nobody signed in. */
	expiresAt: (provider: string) => Promise<number | undefined>
	/** Keep the secret half of a sign-in that was started, until it is completed. A second start replaces the first. */
	savePending: (provider: string, verifier: string) => Promise<void>
	/** The secret of the sign-in that was started last. It is good for one try. */
	takePending: (provider: string) => Promise<string | undefined>
}

/**
 * Keeps a subscription sign-in in the project database, encrypted, because a
 * deploy's disk is thrown away. Access tokens last hours: an old one is
 * swapped for a new one and the new pair is saved, since the provider stops
 * accepting the old refresh token. Servers that find the token old in the
 * same moment take turns through a claim row, so only one spends the refresh
 * token and the others use the pair it saved.
 */
export function createSubscriptionStore(
	client: Client,
	refresh: (refreshToken: string) => Promise<Login>,
	secrets: Secrets,
	now: () => number = Date.now,
	pause: (ms: number) => Promise<unknown> = ms => new Promise(resolve => setTimeout(resolve, ms)),
): SubscriptionStore {
	let ready: Promise<unknown> | undefined
	const prepare = () => ready ??= client.execute(
		'CREATE TABLE IF NOT EXISTS subscription_logins (provider TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at INTEGER NOT NULL)',
	).catch((error) => {
		ready = undefined
		throw error
	})
	const known = new Map<string, Login>()
	/**
	 * Providers whose remembered pair may not be in the database, with what the database held instead
	 * when the save failed: null for no row, undefined when that is not known.
	 */
	const unsaved = new Map<string, string | null | undefined>()
	const refreshing = new Map<string, Promise<Login | undefined>>()

	const write = async (key: string, value: unknown) => {
		await prepare()
		await client.execute({
			sql: 'INSERT INTO subscription_logins (provider, value, updated_at) VALUES (?, ?, ?) ON CONFLICT (provider) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at',
			args: [
				key,
				secrets.seal(value),
				now(),
			],
		})
	}
	const open = async <T>(key: string, kept: string): Promise<T | undefined> => {
		if (!secrets.isSealed(kept)) {
			// Kept readable, from before sign-ins were encrypted: it goes.
			await client.execute({
				sql: 'DELETE FROM subscription_logins WHERE provider = ? AND value = ?',
				args: [key, kept],
			})
			return undefined
		}
		try {
			return secrets.open<T>(kept)
		}
		catch (error) {
			console.error(`[subscription] ${key}: what is kept cannot be decrypted. Check SUBSCRIPTION_SECRET_KEY, or sign in again.`, reason(error))
			return undefined
		}
	}
	const readSealed = async (key: string) => {
		await prepare()
		const { rows } = await client.execute({
			sql: 'SELECT value FROM subscription_logins WHERE provider = ?',
			args: [key],
		})
		return rows.length > 0
			? String(rows[0].value)
			: undefined
	}
	const read = async <T>(key: string): Promise<T | undefined> => {
		const sealed = await readSealed(key)
		return sealed === undefined
			? undefined
			: open<T>(key, sealed)
	}
	/** Writes only over the value it was given, or only into an empty place for null: false when the row holds something else by now. */
	const writeOver = async (key: string, value: unknown, basis: string | null) => {
		if (basis === null) {
			const { rowsAffected } = await client.execute({
				sql: 'INSERT INTO subscription_logins (provider, value, updated_at) VALUES (?, ?, ?) ON CONFLICT (provider) DO NOTHING',
				args: [
					key,
					secrets.seal(value),
					now(),
				],
			})
			return rowsAffected > 0
		}
		const { rowsAffected } = await client.execute({
			sql: 'UPDATE subscription_logins SET value = ?, updated_at = ? WHERE provider = ? AND value = ?',
			args: [
				secrets.seal(value),
				now(),
				key,
				basis,
			],
		})
		return rowsAffected > 0
	}
	const lasts = (login: Login) => login.expires - EARLY_MS > now()
	/**
	 * Only one server at a time holds the claim, from before it reads the pair until after it saved the new one,
	 * or gave up saving it: then the pair lives in this server's memory only, and another server that
	 * refreshes meanwhile spends a token that is already spent and has to be signed in again.
	 * One that died with it loses it after CLAIM_MS. One that is merely slower than that can still
	 * collide with its successor: the refresh call gives up after 15 seconds, a stuck database does not.
	 */
	const claim = async (provider: string, owner: string) => {
		await prepare()
		const { rows } = await client.execute({
			sql: 'INSERT INTO subscription_logins (provider, value, updated_at) VALUES (?, ?, ?) ON CONFLICT (provider) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at WHERE subscription_logins.updated_at < ? RETURNING provider',
			args: [
				`${provider}:refreshing`,
				owner,
				now(),
				now() - CLAIM_MS,
			],
		})
		return rows.length > 0
	}
	/** Gives back only its own claim, never a successor's. */
	const release = (provider: string, owner: string) => client.execute({
		sql: 'DELETE FROM subscription_logins WHERE provider = ? AND value = ?',
		args: [`${provider}:refreshing`, owner],
	})
		.catch(error => console.error(`[subscription] ${provider}: the refresh claim could not be given back. It ends by itself in ${CLAIM_MS / 1000} seconds.`, reason(error)))
	const load = async (provider: string) => {
		const remembered = known.get(provider)
		// A pair the database never got is newer than whatever the database holds.
		if (remembered && (lasts(remembered) || unsaved.has(provider)))
			return remembered
		const login = await read<Login>(provider) ?? remembered
		// Reading took a moment: a pair that arrived meanwhile wins.
		if (known.get(provider) !== remembered)
			return known.get(provider)
		if (login)
			known.set(provider, login)
		return login
	}
	const save = async (provider: string, login: Login) => {
		const kept = { access: login.access, refresh: login.refresh, expires: login.expires }
		known.set(provider, kept)
		unsaved.set(provider, undefined)
		await write(provider, kept)
		if (known.get(provider) === kept)
			unsaved.delete(provider)
	}
	/** Someone signed in while a swap was under way: their sign-in stays, whatever the swap brought. */
	const overtaken = (provider: string, old: Login) => known.get(provider)?.refresh !== old.refresh
	/**
	 * Keeps a swapped-in pair. `basis` is what the database held when the swap began (null: no row,
	 * undefined: not known, so nothing is written). The pair is written only over that, so a sign-in
	 * completed meanwhile, here or on another server, stays. `spent` is the refresh token the swap used up.
	 */
	const keep = async (provider: string, old: Login, spent: string, login: Login, basis: string | null | undefined) => {
		const kept = { access: login.access, refresh: login.refresh, expires: login.expires }
		const remember = (pair: Login, missing?: { over: string | null | undefined }) => {
			// A sign-in made here meanwhile stays, and so does what it noted about being saved.
			if (overtaken(provider, old))
				return known.get(provider)
			known.set(provider, pair)
			if (missing)
				unsaved.set(provider, missing.over)
			else
				unsaved.delete(provider)
			return pair
		}
		let over = basis
		let failure: unknown = new Error('what the database holds could not be read')
		for (let tries = 1; over !== undefined && tries <= 3; tries++) {
			try {
				if (await writeOver(provider, kept, over))
					return remember(kept)
				const sealed = await readSealed(provider)
				const theirs = sealed === undefined
					? undefined
					: await open<Login>(provider, sealed)
				// Someone else's pair, or this one from a write whose answer got lost.
				if (theirs && theirs.refresh !== spent)
					return remember(theirs)
				// The spent pair itself, or nothing: written over. What cannot be read is left alone.
				if (theirs)
					over = sealed
				else if (sealed === undefined || !secrets.isSealed(sealed))
					over = null
				else
					over = undefined
				failure = new Error('what the database holds kept changing')
			}
			catch (error) {
				failure = error
				if (tries < 3)
					await pause(POLL_MS)
			}
		}
		// The old refresh token is spent, so the new pair is used even though it could not be kept.
		console.error(`[subscription] ${provider}: the refreshed sign-in could not be saved. It is tried again at the next refresh, and lost if the server restarts first. Another server would have to be signed in again.`, reason(failure))
		return remember(kept, { over })
	}
	const swap = async (provider: string, old: Login) => {
		const owner = randomUUID()
		for (let waited = 0; ; waited += POLL_MS) {
			// A claim that cannot be asked for is a claim not held: no swap.
			if (await claim(provider, owner)) {
				try {
					// Looked at under the claim: another server may have swapped and saved already.
					const sealed = await readSealed(provider)
					const theirs = sealed === undefined
						? undefined
						: await open<Login>(provider, sealed)
					// The pair this server could not save last time replaced exactly this one: it is spent.
					const replaced = sealed !== undefined && unsaved.get(provider) === sealed
					if (theirs && theirs.refresh !== old.refresh && !replaced) {
						if (!lasts(theirs))
							return await keep(provider, old, theirs.refresh, await refresh(theirs.refresh), sealed)
						if (!overtaken(provider, old)) {
							known.set(provider, theirs)
							unsaved.delete(provider)
						}
						return known.get(provider)
					}
					// Written over its own row or the one it replaced, or into an empty place. What cannot be read is left alone.
					let basis: string | null | undefined
					if (theirs)
						basis = sealed
					else if (sealed === undefined || !secrets.isSealed(sealed))
						basis = null
					return await keep(provider, old, old.refresh, await refresh(old.refresh), basis)
				}
				finally {
					await release(provider, owner)
				}
			}
			if (waited >= CLAIM_MS)
				throw new Error('another server held the refresh claim for too long')
			await pause(POLL_MS)
		}
	}
	/** Two requests that find the token old share one swap: the second refresh token would be refused. */
	const renew = (provider: string, old: Login) => {
		let running = refreshing.get(provider)
		if (!running) {
			running = swap(provider, old)
				// No token: the caller reports the sign-in as ended, and a fallback model takes over.
				.catch((error) => {
					console.error(`[subscription] ${provider}: refreshing the sign-in failed.`, reason(error))
					return undefined
				})
				.finally(() => refreshing.delete(provider))
			refreshing.set(provider, running)
		}
		return running
	}

	return {
		// Only a sign-in made through this store counts, never a key from the server's environment.
		allowEnvironmentFallback: false,
		reload() {},
		get(provider) {
			const login = known.get(provider)
			return login && { type: 'oauth', ...login }
		},
		getStoredApiKey: () => undefined,
		async getApiKey(provider) {
			const login = await load(provider)
			if (!login)
				return undefined
			if (lasts(login))
				return login.access
			return (await renew(provider, login))?.access
		},
		save,
		expiresAt: async provider => (await load(provider))?.expires,
		savePending: (provider, verifier) => write(`${provider}:pending`, { verifier }),
		async takePending(provider) {
			await prepare()
			// One statement, so two completions cannot both get the secret.
			const { rows } = await client.execute({
				sql: 'DELETE FROM subscription_logins WHERE provider = ? RETURNING value, updated_at',
				args: [`${provider}:pending`],
			})
			if (rows.length === 0 || Number(rows[0].updated_at) < now() - PENDING_MS)
				return undefined
			return (await open<{ verifier: string }>(`${provider}:pending`, String(rows[0].value)))?.verifier
		},
	}
}
