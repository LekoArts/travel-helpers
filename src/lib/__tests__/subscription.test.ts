import type { Login } from '../subscription'
import { createClient } from '@libsql/client'
import { describe, expect, it } from 'vitest'
import { createSubscriptionStore } from '../subscription'

const HOUR = 60 * 60 * 1000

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
	}
	return {
		client,
		clock,
		store: createSubscriptionStore(client, refresh, clock.now),
	}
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
		}, clock.now)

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
		}, clock.now)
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
		const other = createSubscriptionStore(client, async () => ({ access: 'a2', refresh: 'r2', expires: clock.now() + 2 * HOUR }), clock.now)
		clock.pass(HOUR)
		await other.getApiKey('anthropic')

		expect(await store.getApiKey('anthropic')).toBe('a2')
	})

	it('still uses a refreshed pair that could not be saved', async () => {
		const { client, store, clock } = setup(async () => ({ access: 'a2', refresh: 'r2', expires: clock.now() + HOUR }))
		await store.save('anthropic', { access: 'a1', refresh: 'r1', expires: clock.now() + HOUR })
		clock.pass(HOUR)
		const execute = client.execute.bind(client)
		client.execute = (async (statement: unknown) => {
			if (typeof statement === 'object' && statement !== null && 'sql' in statement && String(statement.sql).startsWith('INSERT'))
				throw new Error('database is away')
			return execute(statement as Parameters<typeof execute>[0])
		}) as typeof client.execute

		expect(await store.getApiKey('anthropic')).toBe('a2')
		expect(await store.getApiKey('anthropic')).toBe('a2')
	})

	it('refreshes with the unsaved pair, not the spent one still in the database, and saves the next', async () => {
		const used: string[] = []
		const { client, store, clock } = setup(async (token) => {
			used.push(token)
			return { access: `a${used.length + 1}`, refresh: `r${used.length + 1}`, expires: clock.now() + HOUR }
		})
		await store.save('anthropic', { access: 'a1', refresh: 'r1', expires: clock.now() + HOUR })
		clock.pass(HOUR)
		const execute = client.execute.bind(client)
		client.execute = (async (statement: unknown) => {
			if (typeof statement === 'object' && statement !== null && 'sql' in statement && String(statement.sql).startsWith('INSERT'))
				throw new Error('database is away')
			return execute(statement as Parameters<typeof execute>[0])
		}) as typeof client.execute
		await store.getApiKey('anthropic')
		client.execute = execute
		clock.pass(HOUR)

		expect(await store.getApiKey('anthropic')).toBe('a3')
		expect(used).toEqual(['r1', 'r2'])
		const afterRestart = createSubscriptionStore(client, async () => {
			throw new Error('no refresh expected')
		}, clock.now)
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
		}, clock.now)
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
})
