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
	/** Providers whose remembered pair is not in the database. */
	const unsaved = new Set<string>()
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
	/** Writes only over the value it was given: false when the row holds something else by now. */
	const writeOver = async (key: string, value: unknown, basis: string) => {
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
	 * Only one server at a time holds the claim, from before it reads the pair until after it saved the new one.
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
		unsaved.add(provider)
		await write(provider, kept)
		if (known.get(provider) === kept)
			unsaved.delete(provider)
	}
	/** Someone signed in while a swap was under way: their sign-in stays, whatever the swap brought. */
	const overtaken = (provider: string, old: Login) => known.get(provider)?.refresh !== old.refresh
	/**
	 * Keeps a swapped-in pair. `basis` is what the database held when the swap began: the pair is
	 * written only over that, so a sign-in completed meanwhile, here or on another server, stays.
	 */
	const keep = async (provider: string, old: Login, login: Login, basis?: string) => {
		const kept = { access: login.access, refresh: login.refresh, expires: login.expires }
		for (let tries = 1; ; tries++) {
			try {
				if (basis !== undefined && !await writeOver(provider, kept, basis)) {
					const theirs = await read<Login>(provider)
					if (theirs && !overtaken(provider, old))
						known.set(provider, theirs)
					return known.get(provider)
				}
				if (basis === undefined)
					await write(provider, kept)
				if (!overtaken(provider, old)) {
					known.set(provider, kept)
					unsaved.delete(provider)
				}
				return known.get(provider)
			}
			catch (error) {
				if (tries < 3) {
					await pause(POLL_MS)
					continue
				}
				// The old refresh token is spent, so the new pair is used even though it could not be kept.
				console.error(`[subscription] ${provider}: the refreshed sign-in could not be saved. It is tried again at the next refresh, and lost if the server restarts first. Another server would have to be signed in again.`, reason(error))
				if (!overtaken(provider, old)) {
					known.set(provider, kept)
					unsaved.add(provider)
				}
				return known.get(provider)
			}
		}
	}
	const swap = async (provider: string, old: Login) => {
		// A pair the database never got cannot be compared with what other servers see.
		if (unsaved.has(provider))
			return keep(provider, old, await refresh(old.refresh))
		const owner = randomUUID()
		for (let waited = 0; ; waited += POLL_MS) {
			// A claim that cannot be asked for is a claim not held: no swap.
			if (await claim(provider, owner)) {
				try {
					// Looked at under the claim: another server may have swapped and saved already.
					const basis = await readSealed(provider)
					const kept = basis === undefined
						? undefined
						: await open<Login>(provider, basis)
					if (kept && kept.refresh !== old.refresh && lasts(kept)) {
						if (!overtaken(provider, old))
							known.set(provider, kept)
						return known.get(provider)
					}
					return await keep(provider, old, await refresh((kept ?? old).refresh), kept && basis)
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
