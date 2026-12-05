import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { LookupError } from '../../cache'
import { cachedJson, fetchJson, fetchJsonOrNull } from '../lookup'

vi.mock('../../db', async () => {
	const { createClient } = await import('@libsql/client')
	return {
		database: createClient({ url: ':memory:' }),
	}
})

const schema = z.object({
	name: z.string(),
})
function request(answer: unknown, init?: { status?: number, body?: string }) {
	vi.stubGlobal('fetch', vi.fn(async () => init?.body !== undefined
		? new Response(init.body, { status: init.status ?? 200 })
		: Response.json(answer, { status: init?.status ?? 200 })))
}
function cached(key: string, maxAgeMs = 60_000) {
	return cachedJson({
		provider: 'test',
		key,
		maxAgeMs,
		url: 'https://example.test',
		schema,
	})
}

beforeEach(() => {
	vi.unstubAllGlobals()
})

afterEach(() => {
	vi.useRealTimers()
})

describe('fetchJson', () => {
	it('returns an answer in the expected shape', async () => {
		request({ name: 'Lisbon', extra: 1 })

		expect(await fetchJson({ provider: 'test', url: 'https://example.test', schema })).toEqual({ name: 'Lisbon' })
	})

	it('names a limit and a provider in trouble as failures code can act on', async () => {
		request({}, { status: 429 })
		await expect(fetchJson({ provider: 'test', url: 'https://example.test', schema }))
			.rejects
			.toMatchObject({ kind: 'quota', provider: 'test' })

		request({}, { status: 503 })
		await expect(fetchJson({ provider: 'test', url: 'https://example.test', schema }))
			.rejects
			.toMatchObject({ kind: 'transient', provider: 'test' })
	})

	it('leaves a refusal as the provider worded it', async () => {
		request({}, { status: 401 })

		await expect(fetchJson({ provider: 'test', url: 'https://example.test', schema }))
			.rejects
			.not
			.toBeInstanceOf(LookupError)
	})

	it('refuses an answer of the wrong shape', async () => {
		request({ name: 1 })

		await expect(fetchJson({ provider: 'test', url: 'https://example.test', schema }))
			.rejects
			.toMatchObject({ kind: 'upstream-invalid', provider: 'test' })
	})

	it('names a connection failure for a caller outside the cache', async () => {
		vi.stubGlobal('fetch', vi.fn(async () => {
			throw new TypeError('fetch failed')
		}))

		await expect(fetchJson({ provider: 'test', url: 'https://example.test', schema }))
			.rejects
			.toMatchObject({ kind: 'transient', provider: 'test' })
	})

	it('keeps a 404 as a failure unless the caller asked for nothing', async () => {
		request({}, { status: 404 })
		await expect(fetchJson({ provider: 'test', url: 'https://example.test', schema })).rejects.toThrow()

		request({}, { status: 404 })
		expect(await fetchJsonOrNull({ provider: 'test', url: 'https://example.test', schema })).toBeNull()
	})
})

describe('cachedJson', () => {
	it('stores when the answer was read and answers the next call from it', async () => {
		vi.useFakeTimers({
			toFake: ['Date'],
		})
		vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'))
		const fetchMock = vi.fn(async () => Response.json({ name: 'Lisbon' }))
		vi.stubGlobal('fetch', fetchMock)

		const first = await cached('read-once')
		vi.setSystemTime(new Date('2026-01-02T00:00:00.000Z'))
		const second = await cached('read-once')

		expect(first.data).toEqual({ name: 'Lisbon' })
		expect(first.retrievedAt).toBe('2026-01-01T00:00:00.000Z')
		expect(second.retrievedAt).toBe(first.retrievedAt)
		expect(fetchMock).toHaveBeenCalledTimes(1)
	})

	it('retries a failed connection once, as the cache always did', async () => {
		const fetchMock = vi.fn()
			.mockRejectedValueOnce(new TypeError('fetch failed'))
			.mockResolvedValueOnce(Response.json({ name: 'Lisbon' }))
		vi.stubGlobal('fetch', fetchMock)

		expect((await cached('retry-once')).data).toEqual({ name: 'Lisbon' })
		expect(fetchMock).toHaveBeenCalledTimes(2)
	})

	it('answers an expired copy with its original reading time when the provider is down', async () => {
		vi.useFakeTimers({
			toFake: ['Date'],
		})
		vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'))
		const fetchMock = vi.fn(async () => Response.json({ name: 'Lisbon' }))
		vi.stubGlobal('fetch', fetchMock)
		const first = await cached('keep-when-down', -1)

		vi.setSystemTime(new Date('2026-01-02T00:00:00.000Z'))
		const refresh = vi.fn(async () => new Response('', { status: 503 }))
		vi.stubGlobal('fetch', refresh)
		const second = await cached('keep-when-down', -1)

		expect(refresh).toHaveBeenCalledTimes(1)
		expect(second.retrievedAt).toBe('2026-01-01T00:00:00.000Z')
		expect(second.data).toEqual(first.data)
	})

	it('shares one request between callers asking at the same moment', async () => {
		let answer: (response: Response) => void = () => {}
		const fetchMock = vi.fn(() => new Promise<Response>((resolve) => {
			answer = resolve
		}))
		vi.stubGlobal('fetch', fetchMock)

		const first = cached('shared')
		const second = cached('shared')
		await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled())
		answer(Response.json({ name: 'Lisbon' }))

		expect(await first).toEqual(await second)
		expect(fetchMock).toHaveBeenCalledTimes(1)
	})
})
