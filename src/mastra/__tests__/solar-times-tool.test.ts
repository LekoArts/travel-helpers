import { afterEach, describe, expect, it, vi } from 'vitest'
import { solarTimesTool } from '../tools/solar-times-tool'

const run = (input: Record<string, unknown>) => solarTimesTool.execute!(input as never, {} as never)

describe('solar_times', () => {
	afterEach(() => vi.unstubAllGlobals())

	it('answers for coordinates without asking anyone', async () => {
		const fetchMock = vi.fn()
		vi.stubGlobal('fetch', fetchMock)

		const answer = await run({
			lat: 25.0339,
			lon: 121.5645,
			timezone: 'Asia/Taipei',
			date: '2026-06-21',
		})

		expect(answer).toMatchObject({
			status: 'success',
			result: { timezone: 'Asia/Taipei', sunrise: '05:05' },
		})
		expect(fetchMock).not.toHaveBeenCalled()
	})

	it('says the times are in UTC when coordinates come without a zone', async () => {
		const answer = await run({ lat: 25.0339, lon: 121.5645, date: '2026-06-21' })

		expect(answer).toMatchObject({
			status: 'success',
			result: { timezone: 'UTC', sunrise: '21:05' },
		})
	})

	it('asks for a place when it got neither a name nor both coordinates', async () => {
		expect(await run({ lat: 25, date: '2026-06-21' })).toEqual({ status: 'error', errorMessage: 'Give a place name, or both lat and lon.' })
	})

	it('returns an error for a date that does not exist instead of throwing', async () => {
		expect(await run({ lat: 25, lon: 121, date: '2026-02-30' })).toMatchObject({
			status: 'error',
			errorMessage: expect.stringContaining('2026-02-30'),
		})
	})
})
