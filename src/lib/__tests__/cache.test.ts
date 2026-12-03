import { createClient } from '@libsql/client'
import { describe, expect, it, vi } from 'vitest'
import { createLookupCache, QuotaReached } from '../cache'

function cache(limits: Record<string, number> = {}) {
	const clock = {
		now: Date.parse('2027-03-01T10:00:00Z'),
	}
	return {
		clock,
		lookups: createLookupCache(createClient({ url: ':memory:' }), limits, () => clock.now),
	}
}

describe('the lookup cache', () => {
	it('asks the provider once while the stored answer is fresh', async () => {
		const { lookups } = cache()
		const load = vi.fn(async () => ({ name: 'Taipei' }))

		await lookups.cached('p', 'k', 1000, load)
		const second = await lookups.cached('p', 'k', 1000, load)

		expect(second).toEqual({ name: 'Taipei' })
		expect(load).toHaveBeenCalledTimes(1)
	})

	it('asks again once the stored answer ran out', async () => {
		const { lookups, clock } = cache()
		const load = vi.fn().mockResolvedValueOnce('old').mockResolvedValueOnce('new')

		await lookups.cached('p', 'k', 1000, load)
		clock.now += 1001

		expect(await lookups.cached('p', 'k', 1000, load)).toBe('new')
	})

	it('keeps answers of different providers and keys apart', async () => {
		const { lookups } = cache()

		await lookups.cached('p', 'a', 1000, async () => 1)
		await lookups.cached('q', 'a', 1000, async () => 2)

		expect(await lookups.cached('p', 'a', 1000, async () => 9)).toBe(1)
		expect(await lookups.cached('q', 'a', 1000, async () => 9)).toBe(2)
		expect(await lookups.cached('p', 'b', 1000, async () => 3)).toBe(3)
	})

	it('answers from an old copy when the provider fails', async () => {
		const { lookups, clock } = cache()
		await lookups.cached('p', 'k', 1000, async () => 'old')
		clock.now += 5000

		const answer = await lookups.cached('p', 'k', 1000, async () => {
			throw new Error('down')
		})

		expect(answer).toBe('old')
	})

	it('passes the failure on when nothing is stored', async () => {
		const { lookups } = cache()

		await expect(lookups.cached('p', 'k', 1000, async () => {
			throw new Error('down')
		})).rejects.toThrow('down')
	})

	it('tries once more when the connection failed, and not on any other failure', async () => {
		const { lookups } = cache()
		const flaky = vi.fn().mockRejectedValueOnce(new TypeError('fetch failed')).mockResolvedValueOnce('ok')
		const refused = vi.fn().mockRejectedValue(new Error('403'))

		expect(await lookups.cached('p', 'a', 1000, flaky)).toBe('ok')
		await expect(lookups.cached('p', 'b', 1000, refused)).rejects.toThrow('403')
		expect(refused).toHaveBeenCalledTimes(1)
	})

	it('does not try again for an answer that could not be read', async () => {
		const { lookups } = cache()
		const unreadable = vi.fn().mockRejectedValue(new TypeError('Cannot read properties of undefined'))

		await expect(lookups.cached('p', 'a', 1000, unreadable)).rejects.toThrow('Cannot read')
		expect(unreadable).toHaveBeenCalledTimes(1)
	})

	it('counts the second try, and gives up when it would go over the limit', async () => {
		const { lookups } = cache({ p: 1 })
		const flaky = vi.fn().mockRejectedValueOnce(new TypeError('fetch failed')).mockResolvedValueOnce('ok')

		await expect(lookups.cached('p', 'a', 1000, flaky)).rejects.toThrow('fetch failed')
		expect(flaky).toHaveBeenCalledTimes(1)
	})

	it('forgets answers that ran out a month ago', async () => {
		const client = createClient({ url: ':memory:' })
		const clock = {
			now: Date.parse('2027-03-01T10:00:00Z'),
		}
		const lookups = createLookupCache(client, {}, () => clock.now)
		await lookups.cached('p', 'old', 1000, async () => 1)
		clock.now += 40 * 24 * 60 * 60 * 1000

		await lookups.cached('p', 'new', 1000, async () => 2)
		await vi.waitFor(async () => {
			const { rows } = await client.execute('SELECT key FROM lookup_cache')
			expect(rows.map(row => row.key)).toEqual(['new'])
		})
	})

	it('stops asking a provider at its daily limit and starts again the next day', async () => {
		const { lookups, clock } = cache({ p: 2 })
		const load = vi.fn(async () => 'x')

		await lookups.cached('p', 'a', 1000, load)
		await lookups.cached('p', 'b', 1000, load)
		await expect(lookups.cached('p', 'c', 1000, load)).rejects.toBeInstanceOf(QuotaReached)
		expect(load).toHaveBeenCalledTimes(2)

		clock.now += 24 * 60 * 60 * 1000
		expect(await lookups.cached('p', 'c', 1000, load)).toBe('x')
	})

	it('answers from an old copy when the limit is reached', async () => {
		const { lookups, clock } = cache({ p: 1 })
		await lookups.cached('p', 'a', 1000, async () => 'old')
		clock.now += 5000

		expect(await lookups.cached('p', 'a', 1000, async () => 'new')).toBe('old')
	})

	it('does not count answers served from the store', async () => {
		const { lookups } = cache({ p: 1 })
		const load = vi.fn(async () => 'x')

		await lookups.cached('p', 'a', 1000, load)
		await lookups.cached('p', 'a', 1000, load)
		await lookups.cached('p', 'a', 1000, load)

		expect(load).toHaveBeenCalledTimes(1)
	})
})
