import type { Client } from '@libsql/client'
import type { CredentialStore } from '@mastra/code-sdk/auth/types'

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
 * Keeps a subscription sign-in in the project database, because a deploy's
 * disk is thrown away. Access tokens last hours: an old one is swapped for a
 * new one and the new pair is saved, since the provider stops accepting the
 * old refresh token. Made for one server: two that find the token old in the
 * same moment both spend the refresh token, and one of them loses the sign-in.
 */
export function createSubscriptionStore(client: Client, refresh: (refreshToken: string) => Promise<Login>, now: () => number = Date.now): SubscriptionStore {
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
				JSON.stringify(value),
				now(),
			],
		})
	}
	const read = async <T>(key: string): Promise<T | undefined> => {
		await prepare()
		const { rows } = await client.execute({
			sql: 'SELECT value FROM subscription_logins WHERE provider = ?',
			args: [key],
		})
		return rows.length > 0
			? JSON.parse(String(rows[0].value)) as T
			: undefined
	}
	const lasts = (login: Login) => login.expires - EARLY_MS > now()
	/** The database is asked again once the remembered token is old: another process may have swapped it. */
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
	/** Two requests that find the token old share one swap: the second refresh token would be refused. */
	const renew = (provider: string, old: Login) => {
		let running = refreshing.get(provider)
		if (!running) {
			running = refresh(old.refresh)
				.then(async (login) => {
					// Someone signed in while this was under way: their sign-in stays.
					if (known.get(provider)?.refresh !== old.refresh)
						return known.get(provider)
					// The old refresh token is spent now, so the new pair is used even when it could not be kept.
					await save(provider, login).catch(error => console.error(`[subscription] ${provider}: the refreshed sign-in could not be saved. It is tried again at the next refresh, and lost if the server restarts first.`, reason(error)))
					return known.get(provider)
				})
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
				sql: 'DELETE FROM subscription_logins WHERE provider = ? RETURNING value',
				args: [`${provider}:pending`],
			})
			return rows.length > 0
				? (JSON.parse(String(rows[0].value)) as { verifier: string }).verifier
				: undefined
		},
	}
}
