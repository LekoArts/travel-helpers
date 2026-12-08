import type { AnySpan } from '@mastra/core/observability'
import { rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createClient } from '@libsql/client'
import { executeWithContext, initContextStorage } from '@mastra/core/observability/context-storage'
import { describe, expect, it, vi } from 'vitest'
import { createLookupCache, httpFailure, LookupError, QuotaReached } from '../cache'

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

	it('names a used-up day as a quota failure', async () => {
		const { lookups } = cache({ p: 0 })

		const failure = await lookups.cached('p', 'a', 1000, async () => 'x').catch((error: unknown) => error)

		expect(failure).toBeInstanceOf(QuotaReached)
		expect(failure).toBeInstanceOf(LookupError)
		expect(failure).toMatchObject({ kind: 'quota', provider: 'p', period: 'day' })
	})

	it('names a request that ran out of time as a timeout', async () => {
		const { lookups } = cache()

		const failure = await lookups.cached('p', 'a', 1000, async () => {
			// What `fetch` rejects with when its `AbortSignal.timeout()` runs out.
			const signal = AbortSignal.timeout(0)
			await new Promise(resolve => signal.addEventListener('abort', resolve))
			throw signal.reason
		}).catch((error: unknown) => error)

		expect(failure).toBeInstanceOf(LookupError)
		expect(failure).toMatchObject({ kind: 'timeout', provider: 'p' })
	})

	it('names a connection that failed twice as transient', async () => {
		const { lookups } = cache()
		const down = vi.fn().mockRejectedValue(new TypeError('fetch failed'))

		const failure = await lookups.cached('p', 'a', 1000, down).catch((error: unknown) => error)

		expect(failure).toMatchObject({ kind: 'transient', provider: 'p' })
		expect(down).toHaveBeenCalledTimes(2)
	})

	it('passes on the kind a lookup names itself', async () => {
		const { lookups } = cache()
		const kinds = ['not-configured', 'unsupported-region', 'upstream-invalid'] as const

		for (const kind of kinds) {
			const failure = await lookups.cached('p', kind, 1000, async () => {
				throw new LookupError(kind, 'p')
			}).catch((error: unknown) => error)
			expect(failure).toMatchObject({ kind, provider: 'p' })
		}
	})

	it('does not store an answer its lookup refused as unreadable', async () => {
		const { lookups, clock } = cache()
		await lookups.cached('p', 'a', 1000, async () => 'good')
		clock.now += 5000

		const answer = await lookups.cached('p', 'a', 1000, async () => {
			throw new LookupError('upstream-invalid', 'p')
		})
		clock.now += 5000

		expect(answer).toBe('good')
		expect(await lookups.cached('p', 'a', 1000, async () => {
			throw new Error('down')
		})).toBe('good')
	})

	it('reads a limit or a provider in trouble from the response status', () => {
		expect(httpFailure('p', 429, 'm')).toMatchObject({ kind: 'quota' })
		expect(httpFailure('p', 503, 'm')).toMatchObject({ kind: 'transient' })
		expect(httpFailure('p', 408, 'm')).toMatchObject({ kind: 'transient' })
		expect(httpFailure('p', 400, 'm')).not.toBeInstanceOf(LookupError)
		expect(httpFailure('p', 400, 'm').message).toBe('m')
	})

	it('stops at the monthly cap and starts again in the next month', async () => {
		const { lookups, clock } = cache()
		clock.now = Date.parse('2027-03-30T10:00:00Z')
		const load = vi.fn(async () => 'x')
		const capped = { monthlyCap: 2 }

		await lookups.cached('p', 'a', 1000, load, capped)
		clock.now += 24 * 60 * 60 * 1000
		await lookups.cached('p', 'b', 1000, load, capped)
		const failure = await lookups.cached('p', 'c', 1000, load, capped).catch((error: unknown) => error)

		expect(failure).toBeInstanceOf(QuotaReached)
		expect(failure).toMatchObject({ kind: 'quota', period: 'month' })
		expect(load).toHaveBeenCalledTimes(2)

		// 1 April, UTC.
		clock.now += 24 * 60 * 60 * 1000
		expect(await lookups.cached('p', 'c', 1000, load, capped)).toBe('x')
		expect(load).toHaveBeenCalledTimes(3)
	})

	it('holds the daily limit and the monthly cap together', async () => {
		const { lookups, clock } = cache({ p: 1 })
		const load = vi.fn(async () => 'x')
		const capped = { monthlyCap: 2 }

		await lookups.cached('p', 'a', 1000, load, capped)
		await expect(lookups.cached('p', 'b', 1000, load, capped)).rejects.toMatchObject({ period: 'day' })
		clock.now += 24 * 60 * 60 * 1000
		// The refused request counted against the month, so the month is used up now.
		await expect(lookups.cached('p', 'b', 1000, load, capped)).rejects.toMatchObject({ period: 'month' })
		expect(load).toHaveBeenCalledTimes(1)
	})

	it('keeps the month\'s count while it tidies up past days', async () => {
		const client = createClient({ url: ':memory:' })
		const clock = {
			now: Date.parse('2027-03-01T10:00:00Z'),
		}
		const lookups = createLookupCache(client, {}, () => clock.now)
		const load = vi.fn(async () => 'x')
		await lookups.cached('p', 'a', 1000, load, { monthlyCap: 1 })
		// The tidying of this lookup runs in the background and drops what is old by then.
		clock.now += 20 * 24 * 60 * 60 * 1000
		await lookups.cached('q', 'other', 1000, load)
		await vi.waitFor(async () => {
			const { rows } = await client.execute('SELECT key FROM lookup_cache')
			expect(rows).toHaveLength(2)
		})
		await new Promise(resolve => setTimeout(resolve, 20))

		await expect(lookups.cached('p', 'b', 1000, load, { monthlyCap: 1 })).rejects.toMatchObject({ period: 'month' })
	})

	it('stores nothing and reads nothing back when told not to', async () => {
		const client = createClient({ url: ':memory:' })
		const lookups = createLookupCache(client, { p: 2 }, () => Date.parse('2027-03-01T10:00:00Z'))
		const load = vi.fn(async () => 'x')

		await lookups.cached('p', 'a', 1000, load, { store: false })
		await lookups.cached('p', 'a', 1000, load, { store: false })

		expect(load).toHaveBeenCalledTimes(2)
		expect((await client.execute('SELECT key FROM lookup_cache')).rows).toEqual([])
		// Still counted: the third request is over the limit, and there is no stored answer to fall back on.
		await expect(lookups.cached('p', 'a', 1000, load, { store: false })).rejects.toBeInstanceOf(QuotaReached)
	})

	it('sends one request when two ask for the same thing at the same moment', async () => {
		const { lookups } = cache({ p: 5 })
		let answer!: (value: string) => void
		const load = vi.fn(() => new Promise<string>((resolve) => {
			answer = resolve
		}))

		const first = lookups.cached('p', 'a', 1000, load)
		const second = lookups.cached('p', 'a', 1000, load)
		const other = lookups.cached('p', 'b', 1000, async () => 'b')
		await vi.waitFor(() => expect(load).toHaveBeenCalledTimes(1))
		answer('a')

		expect(await Promise.all([first, second, other])).toEqual(['a', 'a', 'b'])
		expect(load).toHaveBeenCalledTimes(1)
	})

	it('asks again after a shared request failed', async () => {
		const { lookups } = cache()
		const load = vi.fn().mockRejectedValueOnce(new Error('down')).mockResolvedValueOnce('ok')

		const both = await Promise.allSettled([
			lookups.cached('p', 'a', 1000, load),
			lookups.cached('p', 'a', 1000, load),
		])

		expect(both.map(result => result.status)).toEqual(['rejected', 'rejected'])
		expect(await lookups.cached('p', 'a', 1000, load)).toBe('ok')
		expect(load).toHaveBeenCalledTimes(2)
	})
	it('keeps a provider\'s requests apart across two servers that share the database', async () => {
		const file = join(tmpdir(), `turns-${process.pid}-${Date.now()}.db`)
		const shared = createClient({ url: `file:${file}` })
		const first = createLookupCache(shared, {})
		const second = createLookupCache(shared, {})
		const times: number[] = []
		const load = async () => {
			times.push(Date.now())
			return 'hours'
		}

		await Promise.all([
			first.cached('nominatim', 'a', 1000, load, { apartMs: 60 }),
			second.cached('nominatim', 'b', 1000, load, { apartMs: 60 }),
			first.cached('nominatim', 'c', 1000, load, { apartMs: 60 }),
		])

		const sorted = [...times].sort((a, b) => a - b)
		expect(sorted).toHaveLength(3)
		expect(sorted[1]! - sorted[0]!).toBeGreaterThanOrEqual(55)
		expect(sorted[2]! - sorted[1]!).toBeGreaterThanOrEqual(55)
		shared.close()
		rmSync(file, { force: true })
	})

	it('keeps requests apart when a server hears back from the database late', async () => {
		const file = join(tmpdir(), `turns-late-${process.pid}-${Date.now()}.db`)
		const shared = createClient({ url: `file:${file}` })
		// A server whose database answers 30 ms late: inside half the pause, so its turn holds.
		const slow = {
			batch: shared.batch.bind(shared),
			execute: async (...args: Parameters<typeof shared.execute>) => {
				const result = await shared.execute(...args)
				await new Promise(resolve => setTimeout(resolve, 30))
				return result
			},
		} as unknown as typeof shared
		const late = createLookupCache(slow, {})
		const quick = createLookupCache(shared, {})
		const times: number[] = []
		const load = async () => {
			times.push(Date.now())
			return 'hours'
		}

		await late.cached('nominatim', 'a', 1000, load, { apartMs: 100 })
		await quick.cached('nominatim', 'b', 1000, load, { apartMs: 100 })

		expect(times[1]! - times[0]!).toBeGreaterThanOrEqual(95)
		shared.close()
		rmSync(file, { force: true })
	})

	it('lets a turn go that the database gave too late to use, and asks on a later one', async () => {
		const client = createClient({ url: ':memory:' })
		let delayed = false
		const slowOnce = {
			batch: client.batch.bind(client),
			execute: async (...args: Parameters<typeof client.execute>) => {
				const result = await client.execute(...args)
				if (!delayed && String((args[0] as { sql?: string }).sql ?? args[0]).startsWith('UPDATE provider_turns')) {
					delayed = true
					await new Promise(resolve => setTimeout(resolve, 80))
				}
				return result
			},
		} as unknown as typeof client
		const started = Date.now()
		const times: number[] = []

		await createLookupCache(slowOnce, {}).cached('nominatim', 'a', 1000, async () => times.push(Date.now()), { apartMs: 100 })

		expect(delayed).toBe(true)
		// The late turn, taken at the start, was held for 150 ms; the request waited for the next.
		expect(times[0]! - started).toBeGreaterThanOrEqual(140)
	})

	it('gives up on a turn that does not come within half a minute', async () => {
		vi.useFakeTimers({
			toFake: ['Date', 'setTimeout'],
		})
		try {
			const client = createClient({ url: ':memory:' })
			const lookups = createLookupCache(client, {})
			await lookups.cached('nominatim', 'warm', 1000, async () => 'x', { apartMs: 10 })
			await client.execute({
				sql: 'UPDATE provider_turns SET next_at = ?',
				args: [Date.now() + 3_600_000],
			})
			const load = vi.fn(async () => 'hours')

			const waiting = lookups.cached('nominatim', 'a', 1000, load, { apartMs: 10 })
			const failed = expect(waiting).rejects.toMatchObject({ kind: 'timeout', provider: 'nominatim' })
			await vi.advanceTimersByTimeAsync(31_000)

			await failed
			expect(load).not.toHaveBeenCalled()
		}
		finally {
			vi.useRealTimers()
		}
	})

	it('keeps the second try after a failed connection apart from the first, and counts both', async () => {
		const { lookups } = cache({ p: 5 })
		const times: number[] = []
		const load = vi.fn(async () => {
			times.push(Date.now())
			if (times.length === 1)
				throw new TypeError('fetch failed')
			return 'ok'
		})

		expect(await lookups.cached('p', 'k', 1000, load, { apartMs: 60 })).toBe('ok')

		expect(load).toHaveBeenCalledTimes(2)
		expect(times[1]! - times[0]!).toBeGreaterThanOrEqual(55)
		await expect(Promise.all([1, 2, 3, 4].map(n => lookups.cached('p', `n${n}`, 1000, async () => n)))).rejects.toBeInstanceOf(QuotaReached)
	})

	it('waits for no turn without a pace', async () => {
		const { lookups } = cache()
		const started = Date.now()

		await Promise.all(['a', 'b', 'c'].map(key => lookups.cached('p', key, 1000, async () => key)))

		expect(Date.now() - started).toBeLessThan(50)
	})
})

/** A span that records the lookup spans and metrics made under it. */
function parentSpan() {
	const children: Array<{ name: string, input: unknown, ended?: { metadata?: Record<string, unknown> }, failed?: { error: Error, metadata?: Record<string, unknown> } }> = []
	const metrics: Array<{ name: string, value: number, labels: Record<string, string> }> = []
	const span = {
		createChildSpan({ name, input }: { name: string, input: unknown }) {
			const child: (typeof children)[number] = { name, input }
			children.push(child)
			return {
				observabilityInstance: {
					getMetricsContext: () => ({
						emit: (name: string, value: number, labels: Record<string, string>) => metrics.push({ name, value, labels }),
					}),
				},
				end: (options: NonNullable<typeof child.ended>) => void (child.ended = options),
				error: (options: NonNullable<typeof child.failed>) => void (child.failed = options),
			}
		},
	}
	return { span: span as unknown as AnySpan, children, metrics }
}

describe('the lookup cache in a trace', () => {
	initContextStorage()

	it('shows each lookup under the span that asked, with what it did and without the answer', async () => {
		const { lookups } = cache({ p: 5 })
		const { span, children, metrics } = parentSpan()

		await executeWithContext({
			span,
			fn: async () => {
				await lookups.cached('p', 'k', 1000, async () => 'secret answer')
				await lookups.cached('p', 'k', 1000, async () => 'secret answer')
			},
		})

		expect(children.map(child => [child.name, child.ended?.metadata?.outcome])).toEqual([
			['lookup: p', 'fresh'],
			['lookup: p', 'cached'],
		])
		expect(children[0]!.input).toEqual({ provider: 'p', request: 'k' })
		expect(JSON.stringify(children)).not.toContain('secret answer')
		expect(metrics.map(metric => [metric.name, metric.labels])).toEqual([
			[
				'travel_lookup_duration_ms',
				{ provider: 'p', outcome: 'fresh' },
			],
			[
				'travel_lookup_duration_ms',
				{ provider: 'p', outcome: 'cached' },
			],
		])
	})

	it('names an old answer, a shared request, a retry and a failure', async () => {
		const { lookups, clock } = cache({ p: 5, q: 0 })
		const { span, children } = parentSpan()
		let calls = 0

		await executeWithContext({
			span,
			fn: async () => {
				await lookups.cached('p', 'old', 1000, async () => 'then')
				clock.now += 2000
				await lookups.cached('p', 'old', 1000, async () => {
					throw new Error('down')
				})
				await Promise.all([1, 2].map(() => lookups.cached('p', 'same', 1000, async () => 'once')))
				await lookups.cached('p', 'flaky', 1000, async () => {
					if (++calls === 1)
						throw new TypeError('fetch failed')
					return 'ok'
				})
				await lookups.cached('q', 'k', 1000, async () => 'never').catch(() => {})
			},
		})

		expect(children.map(child => child.ended?.metadata ?? child.failed?.metadata)).toEqual([
			{ provider: 'p', outcome: 'fresh' },
			{ provider: 'p', outcome: 'stale' },
			{ provider: 'p', outcome: 'fresh' },
			{ provider: 'p', outcome: 'shared' },
			{ provider: 'p', outcome: 'fresh', retried: true },
			{ provider: 'q', outcome: 'failed', failure: 'quota' },
		])
		expect(children.at(-1)!.failed!.error).toBeInstanceOf(QuotaReached)
	})

	it('records the wait for a provider\'s turn', async () => {
		const { lookups } = cache()
		const { span, children } = parentSpan()

		await executeWithContext({
			span,
			fn: () => Promise.all(['a', 'b'].map(key => lookups.cached('p', key, 1000, async () => key, { apartMs: 60 }))),
		})

		expect(Math.max(...children.map(child => Number(child.ended?.metadata?.waitedMs)))).toBeGreaterThanOrEqual(40)
	})

	it('records nothing outside a traced run', async () => {
		const { lookups } = cache()

		expect(await lookups.cached('p', 'k', 1000, async () => 'ok')).toBe('ok')
	})
})
