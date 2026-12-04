import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { indicativeFaresTool } from '../../../mastra/tools/indicative-fares-tool'
import { database } from '../../db'
import { faresSchema, indicativeFares, toFares } from '../fares'

vi.mock('../../db', async () => {
	const { createClient } = await import('@libsql/client')
	return {
		database: createClient({ url: ':memory:' }),
	}
})

/** Travelpayouts' documented answer to "latest prices". Not read live: no token. */
const berlinLisbon = {
	success: true,
	data: [
		{
			show_to_affiliates: true,
			trip_class: 0,
			origin: 'BER',
			destination: 'LIS',
			depart_date: '2027-03-12',
			return_date: '2027-03-19',
			number_of_changes: 1,
			value: 189.5,
			found_at: '2026-12-02T06:33:32+04:00',
			distance: 2313,
			actual: true,
		},
		{
			show_to_affiliates: false,
			trip_class: 0,
			origin: 'BER',
			destination: 'LIS',
			depart_date: '2027-03-09',
			return_date: '2027-03-16',
			number_of_changes: 0,
			value: 142,
			found_at: '2026-12-03T18:01:00+04:00',
			distance: 2313,
			actual: true,
		},
	],
}
const search = { from: 'BER', to: 'LIS', month: '2027-03' }

describe('toFares', () => {
	it('puts the cheapest first and marks every fare as indicative, with the day it was found', () => {
		const fares = toFares(faresSchema.parse(berlinLisbon))

		expect(fares).toEqual([
			{
				from: 'BER',
				to: 'LIS',
				departs: '2027-03-09',
				returns: '2027-03-16',
				price: 142,
				currency: 'EUR',
				changes: 0,
				foundAt: '2026-12-03T14:01:00.000Z',
				indicative: true,
			},
			{
				from: 'BER',
				to: 'LIS',
				departs: '2027-03-12',
				returns: '2027-03-19',
				price: 189.5,
				currency: 'EUR',
				changes: 1,
				foundAt: '2026-12-02T02:33:32.000Z',
				indicative: true,
			},
		])
	})

	it('reads a one-way fare, which has no day back', () => {
		const [fare] = toFares(faresSchema.parse({
			success: true,
			data: [
				{ ...berlinLisbon.data[0], return_date: null },
			],
		}))

		expect(fare).not.toHaveProperty('returns')
		expect(fare).toMatchObject({ indicative: true, foundAt: '2026-12-02T02:33:32.000Z' })
	})

	it('holds at most ten fares', () => {
		const many = Array.from({ length: 30 }, (_, i) => ({ ...berlinLisbon.data[0], value: 100 + i }))

		expect(toFares(faresSchema.parse({ success: true, data: many }))).toHaveLength(10)
	})
})

describe('indicativeFares', () => {
	let fetched: ReturnType<typeof vi.fn<(url: string, init: RequestInit) => Promise<Response>>>
	const answers = (body: unknown, status = 200) => fetched.mockImplementation(async () => new Response(JSON.stringify(body), { status }))

	beforeEach(() => {
		fetched = vi.fn()
		vi.stubGlobal('fetch', fetched)
		vi.stubEnv('TRAVELPAYOUTS_TOKEN', 'test-token')
	})
	afterEach(() => {
		vi.unstubAllGlobals()
		vi.unstubAllEnvs()
	})

	it('asks for the month in euros with the token in a header, and says where the answer is from', async () => {
		answers(berlinLisbon)

		const found = await indicativeFares({ from: 'ber', to: 'lis', month: '2027-03' })

		expect(found.source).toBe('Travelpayouts (prices Aviasales users found)')
		expect(found.fares.every(fare => fare.indicative === true && !Number.isNaN(Date.parse(fare.foundAt)))).toBe(true)
		const [url, init] = fetched.mock.calls[0]!
		const asked = new URL(url)
		expect(`${asked.origin}${asked.pathname}`).toBe('https://api.travelpayouts.com/v2/prices/latest')
		expect(Object.fromEntries(asked.searchParams)).toEqual({
			origin: 'BER',
			destination: 'LIS',
			beginning_of_period: '2027-03-01',
			period_type: 'month',
			one_way: 'false',
			currency: 'eur',
			sorting: 'price',
			show_to_affiliates: 'false',
			limit: '30',
		})
		expect(new Headers(init.headers).get('X-Access-Token')).toBe('test-token')
	})

	it('answers the same question from the stored answer, which does not hold the token', async () => {
		answers(berlinLisbon)

		await indicativeFares({ ...search, month: '2027-04' })
		await indicativeFares({ ...search, month: '2027-04' })

		expect(fetched).toHaveBeenCalledTimes(1)
		const { rows } = await database.execute('SELECT key, data FROM lookup_cache WHERE provider = \'travelpayouts\'')
		expect(rows.length).toBeGreaterThan(0)
		expect(JSON.stringify(rows)).not.toContain('test-token')
	})

	it('is not set up without a token, and sends no request', async () => {
		vi.stubEnv('TRAVELPAYOUTS_TOKEN', '')

		await expect(indicativeFares(search)).rejects.toMatchObject({ kind: 'not-configured', provider: 'travelpayouts' })
		expect(await indicativeFaresTool.execute!({ ...search, oneWay: false }, {} as never)).toEqual({
			status: 'error',
			errorMessage: 'The fares lookup is not set up.',
		})

		expect(fetched).not.toHaveBeenCalled()
	})

	it.each([
		[
			'a failure in a good status',
			{ success: false, data: null, error: 'Unauthorized' },
		],
		[
			'a fare without the day it was found',
			{
				success: true,
				data: [
					{ ...berlinLisbon.data[0], found_at: undefined },
				],
			},
		],
		[
			'a fare with a price that is no number',
			{
				success: true,
				data: [
					{ ...berlinLisbon.data[0], value: 'cheap' },
				],
			},
		],
		['text', 'nope'],
	])('refuses a malformed answer and stores nothing: %s', async (_name, body) => {
		answers(body)

		await expect(indicativeFares({ ...search, month: '2027-05' })).rejects.toMatchObject({ kind: 'upstream-invalid' })
		const { rows } = await database.execute('SELECT key FROM lookup_cache WHERE provider = \'travelpayouts\' AND key LIKE \'%2027-05-01%\'')
		expect(rows).toEqual([])
	})

	it('answers nothing found as no fares, not as a failure', async () => {
		answers({ success: true, data: [] })

		expect((await indicativeFares({ ...search, month: '2027-06' })).fares).toEqual([])
	})

	it('wants three-letter codes and a month in the tool', async () => {
		const check = (input: unknown) => indicativeFaresTool.inputSchema!['~standard'].validate(input)

		expect(await check({ from: 'Berlin', to: 'LIS', month: '2027-03' })).toHaveProperty('issues')
		expect(await check({ from: 'BER', to: 'LIS', month: '2027-13' })).toHaveProperty('issues')
		expect(await check({ from: 'BER', to: 'LIS', month: '2027-03' })).not.toHaveProperty('issues')
	})
})
