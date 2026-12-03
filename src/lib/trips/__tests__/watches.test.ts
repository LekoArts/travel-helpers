import type { WatchSchedules } from '../watches'
import { describe, expect, it } from 'vitest'
import { listWatches, startWatch, stopWatch } from '../watches'

type Row = Awaited<ReturnType<WatchSchedules['list']>>[number] & { resourceId: string }

function fakeSchedules() {
	const stored: Row[] = []
	const schedules: WatchSchedules = {
		list: async ({ resourceId, status }) => stored.filter(row =>
			row.resourceId === resourceId && (status === 'completed') === (row.status === 'completed')),
		create: async ({ id, cron, endAt, inputData, resourceId }) => {
			stored.push({
				id,
				cron,
				endAt,
				inputData,
				resourceId,
				status: 'active',
			})
		},
		update: async (id, patch) => {
			Object.assign(stored.find(row => row.id === id)!, patch)
		},
		delete: async (id) => {
			stored.splice(stored.findIndex(row => row.id === id), 1)
		},
	}
	return { stored, schedules }
}

const NOW = Date.parse('2026-12-03T12:00:00Z')

describe('watches', () => {
	it('starts nothing by itself: a trip has no watches until someone asks', async () => {
		const { schedules } = fakeSchedules()

		expect(await listWatches(schedules, 't1')).toEqual([])
	})

	it('runs the chosen scout at the chosen pace until the trip\'s last day', async () => {
		const { stored, schedules } = fakeSchedules()

		const result = await startWatch(schedules, 't1', 'concert-scout', 'weekly', '2027-03-19', NOW)

		expect(result).toEqual({
			started: true,
			watch: {
				scout: 'concert-scout',
				every: 'weekly',
				until: '2027-03-19',
				paused: false,
			},
		})
		expect(stored).toEqual([
			{
				id: 'watch-concert-scout-t1',
				cron: '0 7 * * 1',
				endAt: Date.parse('2027-03-19T23:59:59Z'),
				inputData: { tripId: 't1', agent: 'concert-scout' },
				resourceId: 'trip:t1',
				status: 'active',
			},
		])
		expect(await listWatches(schedules, 't1')).toEqual([result.started && result.watch])
	})

	it('keeps one watch per scout and trip, and changes it when asked again', async () => {
		const { stored, schedules } = fakeSchedules()
		await startWatch(schedules, 't1', 'concert-scout', 'weekly', '2027-03-19', NOW)
		await startWatch(schedules, 't1', 'deal-watch', 'daily', '2027-03-19', NOW)
		await startWatch(schedules, 't2', 'concert-scout', 'daily', '2027-05-01', NOW)

		await startWatch(schedules, 't1', 'concert-scout', 'daily', '2027-03-21', NOW)

		expect(stored).toHaveLength(3)
		expect(await listWatches(schedules, 't1')).toEqual([
			{
				scout: 'concert-scout',
				every: 'daily',
				until: '2027-03-21',
				paused: false,
			},
			{
				scout: 'deal-watch',
				every: 'daily',
				until: '2027-03-19',
				paused: false,
			},
		])
	})

	it('resumes a paused watch and replaces one that ran out', async () => {
		const { stored, schedules } = fakeSchedules()
		await startWatch(schedules, 't1', 'concert-scout', 'daily', '2027-03-19', NOW)
		stored[0].status = 'paused'
		expect(await listWatches(schedules, 't1')).toMatchObject([
			{ paused: true },
		])

		await startWatch(schedules, 't1', 'concert-scout', 'daily', '2027-03-19', NOW)
		expect(stored[0].status).toBe('active')

		stored[0].status = 'completed'
		expect(await listWatches(schedules, 't1')).toEqual([])
		await startWatch(schedules, 't1', 'concert-scout', 'daily', '2027-04-01', NOW)

		expect(stored).toHaveLength(1)
		expect(stored[0]).toMatchObject({
			status: 'active',
			endAt: Date.parse('2027-04-01T23:59:59Z'),
		})
	})

	it('refuses a last day that is past or not a date', async () => {
		const { stored, schedules } = fakeSchedules()

		for (const until of [
			'2026-12-02',
			'next spring',
			'2027-13-45',
			'2027-02-29',
		]) {
			const result = await startWatch(schedules, 't1', 'concert-scout', 'daily', until, NOW)
			expect(result.started).toBe(false)
		}
		expect(stored).toEqual([])
	})

	it('stops only the named scout on the named trip', async () => {
		const { schedules } = fakeSchedules()
		await startWatch(schedules, 't1', 'concert-scout', 'daily', '2027-03-19', NOW)
		await startWatch(schedules, 't1', 'deal-watch', 'daily', '2027-03-19', NOW)

		expect(await stopWatch(schedules, 't1', 'concert-scout')).toBe(true)
		expect(await stopWatch(schedules, 't1', 'concert-scout')).toBe(false)
		expect(await listWatches(schedules, 't1')).toMatchObject([
			{ scout: 'deal-watch' },
		])
	})
})
