import type { Client, InStatement } from '@libsql/client'
import type { Login } from '../subscription'
import { Buffer } from 'node:buffer'
import { createClient } from '@libsql/client'
import { describe, expect, it, vi } from 'vitest'
import { createSecrets } from '../secrets'
import { createSubscriptionStore } from '../subscription'

const HOUR = 60 * 60 * 1000
const secrets = createSecrets(Buffer.alloc(32, 7).toString('base64'))
async function row(client: Client, key: string) {
	return (await client.execute({
		sql: 'SELECT value FROM subscription_logins WHERE provider = ?',
		args: [key],
	})).rows[0]?.value
}

function setup(refresh: (token: string) => Promise<Login> = async () => {
	throw new Error('no refresh expected')
}) {
	const client = createClient({ url: ':memory:' })
	let time = 1_000_000
	const clock = {
		now: () => time,
		pass: (ms: number) => {
			time += ms
		},
		/** Waiting passes the time at once, and lets what else is under way go on. */
		pause: async (ms: number) => {
			time += ms
			await new Promise(resolve => setTimeout(resolve, 1))
		},
	}
	return {
		client,
		clock,
		store: createSubscriptionStore(client, refresh, secrets, clock.now, clock.pause),
	}
}

/** A write of the sign-in itself, not of the refresh claim or a pending sign-in. */
function savesSignIn(statement: unknown) {
	if (typeof statement !== 'object' || statement === null || !('sql' in statement) || !('args' in statement))
		return false
	const sql = String(statement.sql)
	const args = statement.args as unknown[]
	return (sql.startsWith('INSERT') && args[0] === 'anthropic') || (sql.startsWith('UPDATE') && args[2] === 'anthropic')
}

describe('subscription store', () => {
	it('has no token before anyone signed in', async () => {
		const { store } = setup()

		expect(await store.getApiKey('anthropic')).toBeUndefined()
		expect(store.get('anthropic')).toBeUndefined()
		expect(await store.expiresAt('anthropic')).toBeUndefined()
	})

	it('hands out the access token while it lasts', async () => {
		const { store, clock } = setup()
		await store.save('anthropic', { access: 'a1', refresh: 'r1', expires: clock.now() + HOUR })

		expect(await store.getApiKey('anthropic')).toBe('a1')
		expect(store.get('anthropic')).toEqual({
			type: 'oauth',
			access: 'a1',
			refresh: 'r1',
			expires: clock.now() + HOUR,
		})
	})

	it('survives a restart: a new store on the same database finds the sign-in', async () => {
		const { client, store, clock } = setup()
		await store.save('anthropic', { access: 'a1', refresh: 'r1', expires: clock.now() + HOUR })

		const afterRestart = createSubscriptionStore(client, async () => {
			throw new Error('no refresh expected')
		}, secrets, clock.now, clock.pause)

		expect(await afterRestart.getApiKey('anthropic')).toBe('a1')
	})

	it('swaps an old token once, even when two requests find it old, and keeps the new pair', async () => {
		const used: string[] = []
		const { client, store, clock } = setup(async (token) => {
			used.push(token)
			return { access: 'a2', refresh: 'r2', expires: clock.now() + HOUR }
		})
		await store.save('anthropic', { access: 'a1', refresh: 'r1', expires: clock.now() + HOUR })
		clock.pass(HOUR)

		const tokens = await Promise.all([
			store.getApiKey('anthropic'),
			store.getApiKey('anthropic'),
		])

		expect(tokens).toEqual(['a2', 'a2'])
		expect(used).toEqual(['r1'])
		const afterRestart = createSubscriptionStore(client, async () => {
			throw new Error('no refresh expected')
		}, secrets, clock.now, clock.pause)
		expect(await afterRestart.getApiKey('anthropic')).toBe('a2')
	})

	it('gives no token when the provider refuses the swap, and still knows someone had signed in', async () => {
		const { store, clock } = setup(async () => {
			throw new Error('invalid_grant')
		})
		await store.save('anthropic', { access: 'a1', refresh: 'r1', expires: clock.now() + HOUR })
		clock.pass(2 * HOUR)

		expect(await store.getApiKey('anthropic')).toBeUndefined()
		expect(store.get('anthropic')?.type).toBe('oauth')
	})

	it('keeps a started sign-in\'s secret for exactly one try', async () => {
		const { store } = setup()
		await store.savePending('anthropic', 'verifier-1')

		expect(await store.takePending('anthropic')).toBe('verifier-1')
		expect(await store.takePending('anthropic')).toBeUndefined()
		expect(await store.getApiKey('anthropic')).toBeUndefined()
	})
})

describe('subscription store, when things go wrong', () => {
	it('uses a pair another process swapped in instead of spending the old refresh token again', async () => {
		const { client, store, clock } = setup()
		await store.save('anthropic', { access: 'a1', refresh: 'r1', expires: clock.now() + HOUR })
		const other = createSubscriptionStore(client, async () => ({ access: 'a2', refresh: 'r2', expires: clock.now() + 2 * HOUR }), secrets, clock.now, clock.pause)
		clock.pass(HOUR)
		await other.getApiKey('anthropic')

		expect(await store.getApiKey('anthropic')).toBe('a2')
	})

	it('still uses a refreshed pair that could not be saved', async () => {
		const { client, store, clock } = setup(async () => ({ access: 'a2', refresh: 'r2', expires: clock.now() + HOUR }))
		await store.save('anthropic', { access: 'a1', refresh: 'r1', expires: clock.now() + HOUR })
		clock.pass(HOUR)
		let failed = 0
		const execute = client.execute.bind(client)
		client.execute = (async (statement: unknown) => {
			if (savesSignIn(statement)) {
				failed++
				throw new Error('database is away')
			}
			return execute(statement as Parameters<typeof execute>[0])
		}) as typeof client.execute

		expect(await store.getApiKey('anthropic')).toBe('a2')
		expect(await store.getApiKey('anthropic')).toBe('a2')
		expect(failed).toBe(3)
		expect(secrets.open<Login>(String(await row(client, 'anthropic'))).refresh).toBe('r1')
	})

	it('refreshes with the unsaved pair, not the spent one still in the database, and saves the next', async () => {
		const used: string[] = []
		const { client, store, clock } = setup(async (token) => {
			used.push(token)
			return { access: `a${used.length + 1}`, refresh: `r${used.length + 1}`, expires: clock.now() + HOUR }
		})
		await store.save('anthropic', { access: 'a1', refresh: 'r1', expires: clock.now() + HOUR })
		clock.pass(HOUR)
		let failed = 0
		const execute = client.execute.bind(client)
		client.execute = (async (statement: unknown) => {
			if (savesSignIn(statement)) {
				failed++
				throw new Error('database is away')
			}
			return execute(statement as Parameters<typeof execute>[0])
		}) as typeof client.execute
		await store.getApiKey('anthropic')
		client.execute = execute
		clock.pass(HOUR)
		expect(failed).toBe(3)

		expect(await store.getApiKey('anthropic')).toBe('a3')
		expect(used).toEqual(['r1', 'r2'])
		const afterRestart = createSubscriptionStore(client, async () => {
			throw new Error('no refresh expected')
		}, secrets, clock.now, clock.pause)
		expect(await afterRestart.getApiKey('anthropic')).toBe('a3')
	})

	it('keeps a sign-in made while a refresh of the old one was under way', async () => {
		let finish: (login: Login) => void = () => {}
		const { client, store, clock } = setup(() => new Promise<Login>((resolve) => {
			finish = resolve
		}))
		await store.save('anthropic', { access: 'a1', refresh: 'r1', expires: clock.now() + HOUR })
		clock.pass(HOUR)
		const waiting = store.getApiKey('anthropic')
		await new Promise(resolve => setTimeout(resolve, 5))
		await store.save('anthropic', { access: 'b1', refresh: 'rb1', expires: clock.now() + HOUR })
		finish({ access: 'a2', refresh: 'r2', expires: clock.now() + HOUR })

		expect(await waiting).toBe('b1')
		const afterRestart = createSubscriptionStore(client, async () => {
			throw new Error('no refresh expected')
		}, secrets, clock.now, clock.pause)
		expect(await afterRestart.getApiKey('anthropic')).toBe('b1')
	})

	it('gives a started sign-in\'s secret to only one of two completions', async () => {
		const { store } = setup()
		await store.savePending('anthropic', 'verifier-1')

		const taken = await Promise.all([
			store.takePending('anthropic'),
			store.takePending('anthropic'),
		])

		expect(taken.filter(Boolean)).toEqual(['verifier-1'])
	})

	it('keeps the sign-in encrypted', async () => {
		const { client, store, clock } = setup()
		await store.save('anthropic', { access: 'access-token-1', refresh: 'refresh-token-1', expires: clock.now() + HOUR })
		await store.savePending('anthropic', 'verifier-1')

		for (const key of ['anthropic', 'anthropic:pending']) {
			const kept = String(await row(client, key))
			expect(kept).toMatch(/^travel:secret:v1:/)
			expect(kept).not.toMatch(/token-1|verifier-1/)
		}
	})

	it('gives no token with another key, and leaves the row for the right one', async () => {
		const { client, store, clock } = setup()
		await store.save('anthropic', { access: 'a1', refresh: 'r1', expires: clock.now() + HOUR })
		const noRefresh = async () => {
			throw new Error('no refresh expected')
		}

		const otherKey = createSubscriptionStore(client, noRefresh, createSecrets(Buffer.alloc(32, 8).toString('base64')), clock.now)
		expect(await otherKey.getApiKey('anthropic')).toBeUndefined()
		const noKey = createSubscriptionStore(client, noRefresh, createSecrets(undefined), clock.now)
		expect(await noKey.getApiKey('anthropic')).toBeUndefined()
		await expect(noKey.save('anthropic', { access: 'a', refresh: 'r', expires: 1 })).rejects.toThrow(/SUBSCRIPTION_SECRET_KEY/)

		const rightKey = createSubscriptionStore(client, noRefresh, secrets, clock.now)
		expect(await rightKey.getApiKey('anthropic')).toBe('a1')
	})

	it('refuses a key that is not 32 bytes', () => {
		expect(() => createSecrets('c2hvcnQ=')).toThrow(/32 bytes/)
	})

	it('removes a sign-in kept readable and counts nobody as signed in', async () => {
		const { client, store, clock } = setup()
		await store.expiresAt('anthropic')
		await client.execute({
			sql: 'INSERT INTO subscription_logins (provider, value, updated_at) VALUES (?, ?, ?)',
			args: [
				'anthropic',
				JSON.stringify({ access: 'a1', refresh: 'r1', expires: clock.now() + HOUR }),
				clock.now(),
			],
		})

		expect(await store.getApiKey('anthropic')).toBeUndefined()
		expect(await row(client, 'anthropic')).toBeUndefined()
	})

	it('refuses a sign-in completed more than ten minutes after it was started', async () => {
		const { store, clock } = setup()
		await store.savePending('anthropic', 'verifier-1')
		clock.pass(10 * 60 * 1000 + 1)

		expect(await store.takePending('anthropic')).toBeUndefined()
	})

	it('lets only one of two servers swap an old token, and gives the other the saved pair', async () => {
		let finish: (login: Login) => void = () => {}
		const swaps: string[] = []
		const { client, store: first, clock } = setup((token) => {
			swaps.push(token)
			return new Promise<Login>((resolve) => {
				finish = resolve
			})
		})
		const second = createSubscriptionStore(client, async (token) => {
			swaps.push(`second:${token}`)
			throw new Error('the second server must not swap')
		}, secrets, clock.now, clock.pause)
		await first.save('anthropic', { access: 'a1', refresh: 'r1', expires: clock.now() + HOUR })
		clock.pass(HOUR)

		const fromFirst = first.getApiKey('anthropic')
		await new Promise(resolve => setTimeout(resolve, 5))
		const fromSecond = second.getApiKey('anthropic')
		await new Promise(resolve => setTimeout(resolve, 5))
		finish({ access: 'a2', refresh: 'r2', expires: clock.now() + 2 * HOUR })

		expect(await fromFirst).toBe('a2')
		expect(await fromSecond).toBe('a2')
		expect(swaps).toEqual(['r1'])
		expect(await row(client, 'anthropic:refreshing')).toBeUndefined()
	})

	it('takes over a claim left by a server that died', async () => {
		const { client, store, clock } = setup(async () => ({ access: 'a2', refresh: 'r2', expires: clock.now() + HOUR }))
		await store.save('anthropic', { access: 'a1', refresh: 'r1', expires: clock.now() + HOUR })
		await client.execute({
			sql: 'INSERT INTO subscription_logins (provider, value, updated_at) VALUES (?, \'\', ?)',
			args: [
				'anthropic:refreshing',
				clock.now(),
			],
		})
		clock.pass(HOUR)

		expect(await store.getApiKey('anthropic')).toBe('a2')
	})

	it('holds the claim until the new pair is saved, so a second server never sees the spent one unclaimed', async () => {
		let saved: () => void = () => {}
		const saving = new Promise<void>((resolve) => {
			saved = resolve
		})
		let slow = false
		let held = 0
		const { client, clock } = setup()
		const slowClient = new Proxy(client, {
			get(target, key) {
				if (key !== 'execute')
					return Reflect.get(target, key, target)
				return async (statement: Extract<InStatement, object>) => {
					if (slow && savesSignIn(statement)) {
						held++
						await saving
					}
					return target.execute(statement)
				}
			},
		})
		const swaps: string[] = []
		const swapOnce = (name: string) => async (token: string) => {
			swaps.push(`${name}:${token}`)
			return { access: 'a2', refresh: 'r2', expires: clock.now() + 2 * HOUR }
		}
		const first = createSubscriptionStore(slowClient, swapOnce('first'), secrets, clock.now, clock.pause)
		const second = createSubscriptionStore(client, swapOnce('second'), secrets, clock.now, clock.pause)
		await first.save('anthropic', { access: 'a1', refresh: 'r1', expires: clock.now() + HOUR })
		clock.pass(HOUR)
		slow = true

		const fromFirst = first.getApiKey('anthropic')
		await new Promise(resolve => setTimeout(resolve, 5))
		const fromSecond = second.getApiKey('anthropic')
		await new Promise(resolve => setTimeout(resolve, 5))
		expect(swaps).toEqual(['first:r1'])
		expect(held).toBe(1)
		saved()

		expect(await fromFirst).toBe('a2')
		expect(await fromSecond).toBe('a2')
		expect(swaps).toEqual(['first:r1'])
	})

	it('does not give back a claim that another server took over', async () => {
		let finish: (login: Login) => void = () => {}
		const { client, store, clock } = setup(() => new Promise<Login>((resolve) => {
			finish = resolve
		}))
		await store.save('anthropic', { access: 'a1', refresh: 'r1', expires: clock.now() + HOUR })
		clock.pass(HOUR)

		const waiting = store.getApiKey('anthropic')
		await new Promise(resolve => setTimeout(resolve, 5))
		await client.execute({
			sql: 'UPDATE subscription_logins SET value = ? WHERE provider = ?',
			args: ['successor', 'anthropic:refreshing'],
		})
		finish({ access: 'a2', refresh: 'r2', expires: clock.now() + HOUR })
		await waiting

		expect(await row(client, 'anthropic:refreshing')).toBe('successor')
	})

	it('opens only what it sealed whole', () => {
		const sealed = secrets.seal({ a: 1 })
		const [iv, text, tag] = sealed.slice('travel:secret:v1:'.length).split('.')

		expect(secrets.open(sealed)).toEqual({ a: 1 })
		expect(() => secrets.open(`travel:secret:v1:${iv}.${text}.${tag.slice(0, 6)}`)).toThrow()
		expect(() => secrets.open(`travel:secret:v1:${iv}.${text}.${tag}.extra`)).toThrow()
		expect(() => secrets.open(`travel:secret:v1:${iv}.${text.slice(0, -2)}AA.${tag}`)).toThrow()
		expect(() => createSecrets(`${'!'.repeat(4)}${Buffer.alloc(32, 7).toString('base64')}`)).toThrow(/32 bytes/)
	})

	it('keeps a sign-in made on another server while this one was swapping the old token', async () => {
		let finish: (login: Login) => void = () => {}
		const { client, store: first, clock } = setup(() => new Promise<Login>((resolve) => {
			finish = resolve
		}))
		const second = createSubscriptionStore(client, async () => {
			throw new Error('no refresh expected')
		}, secrets, clock.now, clock.pause)
		await first.save('anthropic', { access: 'a1', refresh: 'r1', expires: clock.now() + HOUR })
		clock.pass(HOUR)

		const waiting = first.getApiKey('anthropic')
		await new Promise(resolve => setTimeout(resolve, 5))
		await second.save('anthropic', { access: 'b1', refresh: 'rb1', expires: clock.now() + HOUR })
		finish({ access: 'a2', refresh: 'r2', expires: clock.now() + HOUR })

		expect(await waiting).toBe('b1')
		expect(await second.getApiKey('anthropic')).toBe('b1')
		expect(secrets.open<Login>(String(await row(client, 'anthropic'))).refresh).toBe('rb1')
	})

	it('keeps a sign-in made on another server over a refreshed pair it could not save before', async () => {
		const { client, store: first, clock } = setup(async token => ({ access: `after-${token}`, refresh: `after-${token}`, expires: clock.now() + HOUR }))
		const second = createSubscriptionStore(client, async () => {
			throw new Error('no refresh expected')
		}, secrets, clock.now, clock.pause)
		await first.save('anthropic', { access: 'a1', refresh: 'r1', expires: clock.now() + HOUR })
		clock.pass(HOUR)
		const execute = client.execute.bind(client)
		client.execute = (async (statement: unknown) => {
			if (savesSignIn(statement))
				throw new Error('database is away')
			return execute(statement as Parameters<typeof execute>[0])
		}) as typeof client.execute
		expect(await first.getApiKey('anthropic')).toBe('after-r1')
		client.execute = execute
		await second.save('anthropic', { access: 'b1', refresh: 'rb1', expires: clock.now() + 3 * HOUR })
		clock.pass(HOUR)

		expect(await first.getApiKey('anthropic')).toBe('b1')
		expect(secrets.open<Login>(String(await row(client, 'anthropic'))).refresh).toBe('rb1')
	})

	it('knows its own pair again when the save went through and only the answer got lost', async () => {
		const used: string[] = []
		const { client, store, clock } = setup(async (token) => {
			used.push(token)
			return { access: `a${used.length + 1}`, refresh: `r${used.length + 1}`, expires: clock.now() + HOUR }
		})
		await store.save('anthropic', { access: 'a1', refresh: 'r1', expires: clock.now() + HOUR })
		clock.pass(HOUR)
		const execute = client.execute.bind(client)
		let lost = 0
		client.execute = (async (statement: unknown) => {
			const result = await execute(statement as Parameters<typeof execute>[0])
			if (savesSignIn(statement) && lost++ === 0)
				throw new Error('connection dropped')
			return result
		}) as typeof client.execute

		expect(await store.getApiKey('anthropic')).toBe('a2')
		expect(lost).toBe(2)
		expect(secrets.open<Login>(String(await row(client, 'anthropic'))).refresh).toBe('r2')
		clock.pass(HOUR)
		expect(await store.getApiKey('anthropic')).toBe('a3')
		expect(used).toEqual(['r1', 'r2'])
		expect(secrets.open<Login>(String(await row(client, 'anthropic'))).refresh).toBe('r3')
	})

	it('puts a refreshed pair back when the row is gone', async () => {
		const { client, store, clock } = setup(async () => ({ access: 'a2', refresh: 'r2', expires: clock.now() + HOUR }))
		await store.save('anthropic', { access: 'a1', refresh: 'r1', expires: clock.now() + HOUR })
		clock.pass(HOUR)
		await client.execute({
			sql: 'DELETE FROM subscription_logins WHERE provider = ?',
			args: ['anthropic'],
		})

		expect(await store.getApiKey('anthropic')).toBe('a2')
		expect(secrets.open<Login>(String(await row(client, 'anthropic'))).refresh).toBe('r2')
	})

	it('lets only one server swap a pair whose save went through unnoticed', async () => {
		const { client, clock } = setup()
		const used: string[] = []
		let hold: Promise<void> | undefined
		const swapper = (name: string) => async (token: string) => {
			used.push(`${name}:${token}`)
			await hold
			return { access: `a${used.length + 1}`, refresh: `r${used.length + 1}`, expires: clock.now() + HOUR }
		}
		let away = false
		const flaky = new Proxy(client, {
			get(target, key) {
				if (key !== 'execute')
					return Reflect.get(target, key, target)
				return async (statement: Extract<InStatement, object>) => {
					const result = await target.execute(statement)
					if (away && savesSignIn(statement))
						throw new Error('connection dropped')
					return result
				}
			},
		})
		const first = createSubscriptionStore(flaky, swapper('first'), secrets, clock.now, clock.pause)
		const second = createSubscriptionStore(client, swapper('second'), secrets, clock.now, clock.pause)
		await first.save('anthropic', { access: 'a1', refresh: 'r1', expires: clock.now() + HOUR })
		clock.pass(HOUR)
		away = true
		expect(await first.getApiKey('anthropic')).toBe('a2')
		away = false
		expect(secrets.open<Login>(String(await row(client, 'anthropic'))).refresh).toBe('r2')
		clock.pass(HOUR)

		let letGo: () => void = () => {}
		hold = new Promise<void>((resolve) => {
			letGo = resolve
		})
		const fromFirst = first.getApiKey('anthropic')
		await vi.waitFor(() => expect(used).toEqual(['first:r1', 'first:r2']))
		// The first holds the claim in the middle of its swap: the second has to wait for it.
		const holder = await row(client, 'anthropic:refreshing')
		const fromSecond = second.getApiKey('anthropic')
		const before = clock.now()
		await vi.waitFor(() => expect(clock.now()).toBeGreaterThan(before))
		expect(await row(client, 'anthropic:refreshing')).toBe(holder)
		expect(used).toHaveLength(2)
		letGo()

		expect(await Promise.all([fromFirst, fromSecond])).toEqual(['a3', 'a3'])
		expect(used).toEqual(['first:r1', 'first:r2'])
		expect(secrets.open<Login>(String(await row(client, 'anthropic'))).refresh).toBe('r3')
	})

	it('leaves alone what it cannot read', async () => {
		const { client, store, clock } = setup(async () => ({ access: 'a2', refresh: 'r2', expires: clock.now() + HOUR }))
		await store.save('anthropic', { access: 'a1', refresh: 'r1', expires: clock.now() + HOUR })
		clock.pass(HOUR)
		const foreign = createSecrets(Buffer.alloc(32, 9).toString('base64')).seal({ access: 'x', refresh: 'x', expires: 0 })
		await client.execute({
			sql: 'UPDATE subscription_logins SET value = ? WHERE provider = ?',
			args: [foreign, 'anthropic'],
		})

		expect(await store.getApiKey('anthropic')).toBe('a2')
		expect(await row(client, 'anthropic')).toBe(foreign)
	})
})
