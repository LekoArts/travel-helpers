import type { Traveler } from '../../lib/trips/access'
import { RequestContext } from '@mastra/core/request-context'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { LookupError } from '../../lib/cache'
import { findLocation } from '../../lib/travel/places'
import { setTraveler } from '../../lib/trips/access'
import { watchTripTool } from '../tools/watch-trip-tool'

vi.mock('../../lib/travel/places', async original => ({
	...await original<object>(),
	findLocation: vi.fn(),
}))

const inPost: Traveler = {
	personId: 'p1',
	name: 'Ada',
	place: 'trip',
	tripId: 't1',
	tripIds: ['t1'],
}
const tripEnds = new Date(Date.now() + 10 * 86_400_000).toISOString().slice(0, 10)
const tripStarts = new Date(Date.now() + 5 * 86_400_000).toISOString().slice(0, 10)

function setup(traveler: Traveler | undefined = inPost) {
	const stored: { id: string, cron: string, endAt: number, status: string, inputData: unknown, resourceId: string }[] = []
	const mastra = {
		schedules: {
			list: async ({ resourceId, status }: { resourceId: string, status?: string }) => stored.filter(row => row.resourceId === resourceId && !status),
			create: async (row: typeof stored[number]) => {
				stored.push({ ...row, status: 'active' })
			},
			update: async (id: string, patch: object) => {
				Object.assign(stored.find(row => row.id === id)!, patch)
			},
			delete: async (id: string) => {
				stored.splice(stored.findIndex(row => row.id === id), 1)
			},
		},
	}
	const requestContext = new RequestContext()
	if (traveler)
		setTraveler(requestContext, traveler)
	const call = (input: Record<string, unknown>) => watchTripTool.execute!(input as never, { mastra, requestContext } as never) as Promise<{ status: string, errorMessage?: string, result?: { watches: { scout: string }[], watchedAt?: string } }>
	return { call, stored }
}

beforeEach(() => {
	vi.mocked(findLocation).mockReset().mockResolvedValue({
		name: 'Lisbon',
		address: 'Lisbon, Portugal',
		lat: 38.72,
		lon: -9.14,
		countryCode: 'pt',
		timezone: 'Europe/Lisbon',
		source: 'map',
	} as never)
})

describe('watch_trip for a watch by rule', () => {
	it('offers weather and hazards beside the scouts, and says they cost no web search', () => {
		expect(watchTripTool.description).toMatch(/- weather: .*\n- hazards: /)
		expect(watchTripTool.description).toContain('no web search')
	})

	it('puts the destination on the map itself and stores the position with the watch', async () => {
		const { call, stored } = setup()

		const answer = await call({
			action: 'start',
			scout: 'weather',
			every: 'daily',
			tripEnds,
			tripStarts,
			destination: 'Lisboa, Portugal',
		})

		expect(answer).toMatchObject({
			status: 'success',
			result: {
				watchedAt: 'Lisbon, Portugal',
				watches: [
					{ scout: 'weather' },
				],
			},
		})
		expect(findLocation).toHaveBeenCalledWith('Lisboa, Portugal')
		expect(stored[0].inputData).toEqual({
			tripId: 't1',
			agent: 'weather',
			lat: 38.72,
			lon: -9.14,
			from: tripStarts,
			until: tripEnds,
		})
	})

	it('starts nothing without a destination or a first day, and looks nothing up', async () => {
		const { call, stored } = setup()

		expect(await call({
			action: 'start',
			scout: 'hazards',
			every: 'daily',
			tripEnds,
			tripStarts,
		})).toMatchObject({ status: 'error' })
		expect(await call({
			action: 'start',
			scout: 'hazards',
			every: 'daily',
			tripEnds,
			destination: 'Lisboa, Portugal',
		})).toMatchObject({ status: 'error' })

		expect(findLocation).not.toHaveBeenCalled()
		expect(stored).toEqual([])
	})

	it('says so when the map does not know the place, or cannot be asked', async () => {
		const { call, stored } = setup()
		vi.mocked(findLocation).mockResolvedValueOnce(undefined)
		const unknown = await call({
			action: 'start',
			scout: 'weather',
			every: 'daily',
			tripEnds,
			tripStarts,
			destination: 'Nowhere',
		})
		vi.mocked(findLocation).mockRejectedValueOnce(new LookupError('quota', 'geoapify', 'used up'))
		const down = await call({
			action: 'start',
			scout: 'weather',
			every: 'daily',
			tripEnds,
			tripStarts,
			destination: 'Lisboa, Portugal',
		})

		expect(unknown).toMatchObject({
			status: 'error',
			errorMessage: expect.stringContaining('does not know "Nowhere"'),
		})
		expect(down.status).toBe('error')
		expect(down.errorMessage).not.toBe('')
		expect(stored).toEqual([])
	})

	it('looks no place up for a scout', async () => {
		const { call, stored } = setup()

		expect(await call({
			action: 'start',
			scout: 'event-scout',
			every: 'weekly',
			tripEnds,
			destination: 'Lisboa, Portugal',
			tripStarts,
		})).toMatchObject({ status: 'success' })

		expect(findLocation).not.toHaveBeenCalled()
		expect(stored[0].inputData).toEqual({ tripId: 't1', agent: 'event-scout' })
	})

	it('stops a rule watch, and works only in the trip\'s post', async () => {
		const { call, stored } = setup()
		await call({
			action: 'start',
			scout: 'weather',
			every: 'daily',
			tripEnds,
			tripStarts,
			destination: 'Lisboa, Portugal',
		})

		expect(await call({ action: 'stop', scout: 'weather' })).toMatchObject({
			status: 'success',
			result: { watches: [] },
		})
		expect(stored).toEqual([])
		expect(await setup({ ...inPost, place: 'dm', tripId: undefined } as never).call({ action: 'list' })).toMatchObject({ status: 'error' })
	})
})
