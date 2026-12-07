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

		const result = await startWatch(schedules, 't1', 'event-scout', 'weekly', '2027-03-19', NOW)

		expect(result).toEqual({
			started: true,
			watch: {
				scout: 'event-scout',
				every: 'weekly',
				until: '2027-03-19',
				paused: false,
			},
		})
		expect(stored).toEqual([
			{
				id: 'watch-event-scout-t1',
				cron: '0 7 * * 1',
				endAt: Date.parse('2027-03-19T23:59:59Z'),
				inputData: { tripId: 't1', agent: 'event-scout' },
				resourceId: 'trip:t1',
				status: 'active',
			},
		])
		expect(await listWatches(schedules, 't1')).toEqual([result.started && result.watch])
	})

	it('keeps one watch per scout and trip, and changes it when asked again', async () => {
		const { stored, schedules } = fakeSchedules()
		await startWatch(schedules, 't1', 'event-scout', 'weekly', '2027-03-19', NOW)
		await startWatch(schedules, 't1', 'deal-watch', 'daily', '2027-03-19', NOW)
		await startWatch(schedules, 't2', 'event-scout', 'daily', '2027-05-01', NOW)

		await startWatch(schedules, 't1', 'event-scout', 'daily', '2027-03-21', NOW)

		expect(stored).toHaveLength(3)
		expect(await listWatches(schedules, 't1')).toEqual([
			{
				scout: 'event-scout',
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
		await startWatch(schedules, 't1', 'event-scout', 'daily', '2027-03-19', NOW)
		stored[0].status = 'paused'
		expect(await listWatches(schedules, 't1')).toMatchObject([
			{ paused: true },
		])

		await startWatch(schedules, 't1', 'event-scout', 'daily', '2027-03-19', NOW)
		expect(stored[0].status).toBe('active')

		stored[0].status = 'completed'
		expect(await listWatches(schedules, 't1')).toEqual([])
		await startWatch(schedules, 't1', 'event-scout', 'daily', '2027-04-01', NOW)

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
			const result = await startWatch(schedules, 't1', 'event-scout', 'daily', until, NOW)
			expect(result.started).toBe(false)
		}
		expect(stored).toEqual([])
	})

	it('refuses a watch whose first run would come after the trip ends, which the scheduler would end without a word', async () => {
		const { stored, schedules } = fakeSchedules()
		// NOW is Thursday 3 December 2026, 13:00 in Berlin: the next Monday run is 7 December at 07:00.
		const weekly = await startWatch(schedules, 't1', 'event-scout', 'weekly', '2026-12-06', NOW)
		const sameDay = await startWatch(schedules, 't1', 'event-scout', 'daily', '2026-12-03', NOW)

		expect(weekly).toEqual({
			started: false,
			reason: expect.stringContaining('A daily one would.'),
		})
		expect(sameDay).toMatchObject({ started: false })
		expect(stored).toEqual([])
		expect(await startWatch(schedules, 't1', 'event-scout', 'weekly', '2026-12-07', NOW)).toMatchObject({ started: true })
		expect(await startWatch(schedules, 't1', 'deal-watch', 'daily', '2026-12-04', NOW)).toMatchObject({ started: true })
	})

	it('stops only the named scout on the named trip', async () => {
		const { schedules } = fakeSchedules()
		await startWatch(schedules, 't1', 'event-scout', 'daily', '2027-03-19', NOW)
		await startWatch(schedules, 't1', 'deal-watch', 'daily', '2027-03-19', NOW)

		expect(await stopWatch(schedules, 't1', 'event-scout')).toBe(true)
		expect(await stopWatch(schedules, 't1', 'event-scout')).toBe(false)
		expect(await listWatches(schedules, 't1')).toMatchObject([
			{ scout: 'deal-watch' },
		])
	})

	it('stores where and from when a rule watch looks, with its schedule', async () => {
		const { stored, schedules } = fakeSchedules()

		const result = await startWatch(schedules, 't1', 'weather', 'daily', '2027-03-19', NOW, { lat: 38.72, lon: -9.14, from: '2027-03-12' })

		expect(result).toMatchObject({
			started: true,
			watch: { scout: 'weather', every: 'daily', until: '2027-03-19' },
		})
		expect(stored[0].inputData).toEqual({
			tripId: 't1',
			agent: 'weather',
			lat: 38.72,
			lon: -9.14,
			from: '2027-03-12',
			until: '2027-03-19',
		})
		expect(await listWatches(schedules, 't1')).toHaveLength(1)
	})

	it('runs a rule watch a day past the last day, which is still on west of UTC, and names the last day itself', async () => {
		const { stored, schedules } = fakeSchedules()

		await startWatch(schedules, 't1', 'weather', 'daily', '2027-03-13', NOW, { lat: 34.05, lon: -118.24, from: '2027-03-12' })
		await startWatch(schedules, 't1', 'event-scout', 'daily', '2027-03-13', NOW)

		// 07:00 in Berlin on 14 March, when it is 22:00 on 13 March in Los Angeles.
		const lastRun = Date.parse('2027-03-14T06:00:00Z')
		expect(stored.find(row => row.id === 'watch-weather-t1')!.endAt).toBeGreaterThan(lastRun)
		expect(stored.find(row => row.id === 'watch-event-scout-t1')!.endAt).toBeLessThan(lastRun)
		expect((await listWatches(schedules, 't1')).map(watch => watch.until)).toEqual(['2027-03-13', '2027-03-13'])
	})

	it('starts no rule watch without a place, or with a first day after the last', async () => {
		const { stored, schedules } = fakeSchedules()

		expect(await startWatch(schedules, 't1', 'hazards', 'daily', '2027-03-19', NOW)).toMatchObject({ started: false })
		expect(await startWatch(schedules, 't1', 'hazards', 'daily', '2027-03-19', NOW, { lat: 1, lon: 2, from: '2027-03-20' })).toMatchObject({ started: false })
		expect(await startWatch(schedules, 't1', 'hazards', 'daily', '2027-03-19', NOW, { lat: 1, lon: 2, from: 'soon' })).toMatchObject({ started: false })
		// 2027 is no leap year.
		expect(await startWatch(schedules, 't1', 'hazards', 'daily', '2027-03-19', NOW, { lat: 1, lon: 2, from: '2027-02-29' })).toMatchObject({ started: false })
		expect(stored).toEqual([])
	})

	it('moves a rule watch that is already running, and keeps one watch per kind', async () => {
		const { stored, schedules } = fakeSchedules()
		await startWatch(schedules, 't1', 'weather', 'daily', '2027-03-19', NOW, { lat: 38.72, lon: -9.14, from: '2027-03-12' })
		await startWatch(schedules, 't1', 'hazards', 'daily', '2027-03-19', NOW, { lat: 38.72, lon: -9.14, from: '2027-03-12' })

		await startWatch(schedules, 't1', 'weather', 'weekly', '2027-03-21', NOW, { lat: 41.15, lon: -8.61, from: '2027-03-14' })

		expect(stored).toHaveLength(2)
		expect(stored[0].inputData).toMatchObject({
			agent: 'weather',
			lat: 41.15,
			lon: -8.61,
			from: '2027-03-14',
			until: '2027-03-21',
		})
		expect(await stopWatch(schedules, 't1', 'weather')).toBe(true)
		expect((await listWatches(schedules, 't1')).map(w => w.scout)).toEqual(['hazards'])
	})

	it('gives a scout no place, even when one is handed in', async () => {
		const { stored, schedules } = fakeSchedules()

		await startWatch(schedules, 't1', 'event-scout', 'daily', '2027-03-19', NOW, { lat: 1, lon: 2, from: '2027-03-12' })

		expect(stored[0].inputData).toEqual({ tripId: 't1', agent: 'event-scout' })
	})
})
