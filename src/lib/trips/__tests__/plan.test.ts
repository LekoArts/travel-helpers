import type { TravelTimes } from '../../travel/routes'
import type { Leg, Plan, PlanLimits, Stop } from '../plan'
import { describe, expect, it, vi } from 'vitest'
import { checkPlan, measureAndCheck, measurePlan, planRequest, planSchema, planText, repairRequest } from '../plan'

function stop(name: string, start: string, end: string, extra: Partial<Stop> = {}): Stop {
	return {
		name,
		kind: 'sight',
		start,
		end,
		lat: 25,
		lon: 121.5,
		arriveBy: 'walk',
		fixed: false,
		note: '',
		...extra,
	}
}

function plan(...days: [date: string, ...stops: Stop[]][]): Plan {
	return {
		days: days.map(([date, ...stops]) => ({
			date,
			theme: 'A day',
			stops: stops.map((s, i) => i === 0
				? { ...s, arriveBy: null }
				: s),
		})),
		assumptions: [],
		unknowns: [],
	}
}

const trip: PlanLimits = { startDate: '2027-05-01', endDate: '2027-05-01', fixed: [] }
function leg(stopIndex: number, minutes: number | null, km: number | null, mode: Leg['mode'] = 'walk'): Leg {
	return {
		date: '2027-05-01',
		stop: stopIndex,
		from: 'a',
		to: 'b',
		mode,
		minutes,
		km,
	}
}
const errors = (issues: ReturnType<typeof checkPlan>) => issues.filter(issue => issue.severity === 'error').map(issue => issue.message)
const warnings = (issues: ReturnType<typeof checkPlan>) => issues.filter(issue => issue.severity === 'warning').map(issue => issue.message)

describe('checkPlan', () => {
	it('finds nothing wrong with a day that fits', () => {
		const day = plan([
			'2027-05-01',
			stop('Temple', '09:00', '10:00'),
			stop('Museum', '10:30', '12:00'),
		])

		expect(checkPlan(day, trip, [
			leg(1, 20, 1.5),
		])).toEqual([])
	})

	it('says when the way to the next stop takes longer than the plan leaves', () => {
		const day = plan([
			'2027-05-01',
			stop('Temple', '09:00', '10:00'),
			stop('Museum', '10:30', '12:00'),
		])

		expect(errors(checkPlan(day, trip, [
			leg(1, 71, 5.8),
		]))).toEqual([
			'"Temple" to "Museum" takes 71 minutes by walk (5.8 km), but the plan leaves 30.',
		])
	})

	it('does not judge public transport, only says what a car takes', () => {
		const day = plan([
			'2027-05-01',
			stop('Tokyo', '09:00', '10:00'),
			stop('Kyoto', '12:30', '15:00', { arriveBy: 'transit' }),
		])
		const checked = checkPlan(day, trip, [
			leg(1, 330, 460, 'transit'),
		])

		expect(errors(checked)).toEqual([])
		expect(warnings(checked)).toEqual(['"Tokyo" to "Kyoto" by public transport is not checked against a timetable: 150 minutes planned for 460 km, which takes 330 by car.'])
	})

	it('says when stops overlap, run backwards or do not say how to get there', () => {
		const day = plan([
			'2027-05-01',
			stop('Temple', '09:00', '11:00'),
			stop('Museum', '10:30', '10:00'),
			stop('Park', '12:00', '13:00', { arriveBy: null }),
		])

		expect(errors(checkPlan(day, trip, []))).toEqual([
			'"Museum" ends at 10:00, not after it starts at 10:30.',
			'"Museum" starts at 10:30, before "Temple" ends at 11:00.',
			'"Park" does not say how the travelers get there from "Museum".',
		])
	})

	it('warns, and does not fail, when a way could not be measured', () => {
		const day = plan([
			'2027-05-01',
			stop('Temple', '09:00', '10:00'),
			stop('Hidden bar', '10:30', '12:00', { lat: null, lon: null, kind: 'meal' }),
		])
		const checked = checkPlan(day, trip, [])

		expect(errors(checked)).toEqual([])
		expect(warnings(checked)).toEqual(['The way from "Temple" to "Hidden bar" could not be measured, so its 30 minutes are unchecked.'])
	})

	it('adds up a day\'s walking against the limit', () => {
		const day = plan([
			'2027-05-01',
			stop('A', '09:00', '10:00'),
			stop('B', '11:00', '12:00'),
			stop('C', '13:00', '14:00'),
			stop('D', '15:00', '16:00', { arriveBy: 'drive' }),
		])
		const legs = [
			leg(1, 40, 3.2),
			leg(2, 45, 3.4),
			leg(3, 20, 12, 'drive'),
		]

		expect(errors(checkPlan(day, { ...trip, maxWalkKmPerDay: 5 }, legs))).toEqual(['6.6 km of walking between stops, over the limit of 5 km.'])
		expect(errors(checkPlan(day, { ...trip, maxWalkKmPerDay: 7 }, legs))).toEqual([])
	})

	it('keeps bookings exactly as they were given', () => {
		const fixed = [
			{
				name: 'Flight home',
				date: '2027-05-01',
				start: '18:00',
				end: '21:00',
			},
			{
				name: 'Tea ceremony',
				date: '2027-05-01',
				start: '14:00',
				end: '15:00',
			},
		]
		const moved = plan([
			'2027-05-01',
			stop('Temple', '09:00', '10:00'),
			stop('flight home', '17:00', '20:00', { fixed: true, kind: 'travel' }),
		])

		expect(errors(checkPlan(moved, { ...trip, fixed }, [
			leg(1, 30, 2),
		]))).toEqual([
			'The booking "Flight home" is 18:00 to 21:00, but the plan has it 17:00 to 20:00.',
			'The booking "Tea ceremony" on 2027-05-01, 14:00 to 15:00, is missing from the plan.',
		])
	})

	it('refuses a second stop under a booking\'s name, and a booking that lost its mark', () => {
		const fixed = [
			{
				name: 'Tea ceremony',
				date: '2027-05-01',
				start: '14:00',
				end: '15:00',
			},
		]
		const doubled = plan([
			'2027-05-01',
			stop('Tea ceremony', '14:00', '15:00', { fixed: true, kind: 'meal' }),
			stop('Tea ceremony', '17:00', '18:00', { fixed: true, kind: 'meal', arriveBy: 'walk' }),
		])
		const unmarked = plan([
			'2027-05-01',
			stop('Tea ceremony', '14:00', '15:00', { fixed: false }),
		])

		expect(errors(checkPlan(doubled, { ...trip, fixed }, [
			leg(1, 0, 0),
		]))).toEqual(['"Tea ceremony" is marked as booked, but no such booking was given.'])
		expect(errors(checkPlan(unmarked, { ...trip, fixed }, []))).toEqual(['The booking "Tea ceremony" on 2027-05-01 is in the plan but not marked as booked.'])
	})

	it('wants days in order and no more stops than a day holds', () => {
		const backwards = plan([
			'2027-05-02',
			stop('A', '09:00', '10:00'),
		], [
			'2027-05-01',
			stop('B', '09:00', '10:00'),
		])
		const crowded = plan([
			'2027-05-01',
			...Array.from({ length: 21 }, (_, i) => stop(`S${i}`, `${String(i).padStart(2, '0')}:00`, `${String(i).padStart(2, '0')}:30`, {
				lat: null,
				lon: null,
				kind: 'rest',
				arriveBy: i ? 'walk' : null,
			})),
		])

		expect(errors(checkPlan(backwards, { ...trip, endDate: '2027-05-02' }, []))).toEqual(['2027-05-01 comes after a later day. Days go in order.'])
		expect(errors(checkPlan(crowded, trip, []))).toEqual(['21 stops in one day. At most 20.'])
	})

	it('refuses a booking the planner made up', () => {
		const day = plan([
			'2027-05-01',
			stop('Dinner at Raw', '19:00', '21:00', { fixed: true, kind: 'meal' }),
		])

		expect(errors(checkPlan(day, trip, []))).toEqual(['"Dinner at Raw" is marked as booked, but no such booking was given.'])
	})

	it('says when a day is outside the trip, planned twice or not planned', () => {
		const days = plan([
			'2027-05-01',
			stop('A', '09:00', '10:00'),
		], [
			'2027-05-01',
			stop('B', '09:00', '10:00'),
		], [
			'2027-05-09',
			stop('C', '09:00', '10:00'),
		])
		const checked = checkPlan(days, { ...trip, endDate: '2027-05-02' }, [])

		expect(errors(checked)).toEqual(['2027-05-01 is planned twice.', '2027-05-09 is outside the trip (2027-05-01 to 2027-05-02).'])
		expect(warnings(checked)).toEqual(['2027-05-02 has no plan.'])
	})

	it('warns about the same sight on two days, not about two lunches', () => {
		const days = plan([
			'2027-05-01',
			stop('Temple', '09:00', '10:00'),
			stop('Lunch', '12:00', '13:00', { kind: 'meal' }),
		], [
			'2027-05-02',
			stop('temple ', '09:00', '10:00'),
			stop('Lunch', '12:00', '13:00', { kind: 'meal' }),
		])
		const checked = checkPlan(days, { ...trip, endDate: '2027-05-02' }, [
			leg(1, 10, 1),
			{
				...leg(1, 10, 1),
				date: '2027-05-02',
			},
		])

		expect(warnings(checked)).toEqual(['"temple " is planned on 2027-05-01 and again on 2027-05-02.'])
	})
})

describe('measurePlan', () => {
	const matrix = (mode: TravelTimes['mode'], n: number): TravelTimes => ({
		mode,
		minutes: Array.from({ length: n }, (_, from) => Array.from({ length: n }, (_, to) => from * 10 + to)),
		km: Array.from({ length: n }, (_, from) => Array.from({ length: n }, (_, to) => from + to / 10)),
		source: 'test',
		retrievedAt: '',
	})

	it('makes no further request once it is called off', async () => {
		const stopper = new AbortController()
		const measure = vi.fn(async (points: unknown[], mode: TravelTimes['mode']) => {
			stopper.abort()
			return matrix(mode, points.length)
		})
		const days = planSchema.parse({
			days: ['2027-05-01', '2027-05-02'].map(date => ({
				date,
				theme: '',
				stops: [
					stop('A', '09:00', '10:00'),
					stop('B', '11:00', '12:00'),
				],
			})),
			assumptions: [],
			unknowns: [],
		})

		await expect(measurePlan(days, measure, stopper.signal)).rejects.toThrow()
		expect(measure).toHaveBeenCalledTimes(1)
	})

	it('measures each day once per way of moving, transit as driving', async () => {
		const measure = vi.fn(async (points: unknown[], mode: TravelTimes['mode']) => matrix(mode, points.length))
		const day = plan([
			'2027-05-01',
			stop('A', '09:00', '10:00'),
			stop('B', '11:00', '12:00'),
			stop('No position', '12:00', '13:00', { lat: null, lon: null }),
			stop('C', '13:00', '14:00', { arriveBy: 'transit' }),
			stop('D', '15:00', '16:00'),
		])

		const legs = await measurePlan(day, measure)

		expect(measure.mock.calls.map(([points, mode]) => [points.length, mode])).toEqual([
			[4, 'walk'],
		])
		expect(legs).toEqual([
			{
				date: '2027-05-01',
				stop: 1,
				from: 'A',
				to: 'B',
				mode: 'walk',
				minutes: 1,
				km: 0.1,
			},
			{
				date: '2027-05-01',
				stop: 4,
				from: 'C',
				to: 'D',
				mode: 'walk',
				minutes: 23,
				km: 2.3,
			},
		])
	})

	it('measures transit between two stops with positions as driving', async () => {
		const measure = vi.fn(async (points: unknown[], mode: TravelTimes['mode']) => matrix(mode, points.length))
		const day = plan([
			'2027-05-01',
			stop('A', '09:00', '10:00'),
			stop('B', '11:00', '12:00', { arriveBy: 'transit' }),
		])

		const legs = await measurePlan(day, measure)

		expect(measure).toHaveBeenCalledWith(expect.anything(), 'drive')
		expect(legs[0]).toMatchObject({ mode: 'transit', minutes: 1 })
	})

	it('leaves a day unmeasured when the measuring fails', async () => {
		const day = plan([
			'2027-05-01',
			stop('A', '09:00', '10:00'),
			stop('B', '11:00', '12:00'),
		])

		const legs = await measurePlan(day, async () => {
			throw new Error('quota')
		})

		expect(legs).toEqual([
			{
				date: '2027-05-01',
				stop: 1,
				from: 'A',
				to: 'B',
				mode: 'walk',
				minutes: null,
				km: null,
			},
		])
	})
})

describe('the plan schema', () => {
	it('refuses a time that is not on a clock', () => {
		const bad = plan([
			'2027-05-01',
			stop('A', '9:00', '25:00'),
		])

		expect(planSchema.safeParse(bad).success).toBe(false)
		expect(planSchema.safeParse(plan([
			'2027-02-30',
			stop('A', '09:00', '10:00'),
		])).success).toBe(false)
		expect(planSchema.safeParse(plan([
			'2027-05-01',
			stop('A', '09:00', '10:00'),
		])).success).toBe(true)
	})
})

describe('planText', () => {
	it('writes a day with its times, ways and bookings', () => {
		const text = planText(plan([
			'2027-05-01',
			stop('Temple', '09:00', '10:00'),
			stop('Flight', '18:00', '21:00', { fixed: true, arriveBy: 'transit', note: 'Leave by 15:30' }),
		]))

		expect(text).toBe('2027-05-01: A day\n- 09:00–10:00 Temple\n- 18:00–21:00 Flight (transit) [booked] — Leave by 15:30')
	})
})

describe('sending a plan back', () => {
	it('checks a plan on the ways it measured', async () => {
		const day = plan([
			'2027-05-01',
			stop('A', '09:00', '10:00'),
			stop('B', '10:10', '11:00'),
		])
		const issues = await measureAndCheck(day, trip, async () => ({
			mode: 'walk',
			minutes: [
				[0, 45],
				[45, 0],
			],
			km: [
				[0, 3],
				[3, 0],
			],
			source: 'test',
			retrievedAt: '',
		}))

		expect(errors(issues)).toEqual(['"A" to "B" takes 45 minutes by walk (3 km), but the plan leaves 10.'])
	})

	it('names what cannot work and leaves out what is only worth knowing', () => {
		const day = plan([
			'2027-05-01',
			stop('A', '09:00', '10:00'),
		])
		const text = repairRequest('Two days in Lisbon.', day, [
			{ severity: 'error', date: '2027-05-01', message: 'Too far.' },
			{ severity: 'warning', message: 'No position.' },
		])

		expect(text).toContain('- 2027-05-01: Too far.')
		expect(text).not.toContain('No position.')
		expect(text).toContain(JSON.stringify(day))
		expect(text).toContain('Two days in Lisbon.')
	})

	it('tells the planner the dates, the walking limit and what is booked', () => {
		const booked = {
			date: '2027-05-01',
			name: 'Dinner',
			start: '19:00',
			end: '21:00',
		}
		const text = planRequest('Two days in Lisbon.', {
			startDate: '2027-05-01',
			endDate: '2027-05-02',
			maxWalkKmPerDay: 8,
			fixed: [booked],
		})

		expect(text).toContain('from 2027-05-01 to 2027-05-02')
		expect(text).toContain('At most 8 km')
		expect(text).toContain(JSON.stringify(booked))
		expect(planRequest('A day.', { startDate: '2027-05-01', endDate: '2027-05-01', fixed: [] })).toContain('nothing')
	})
})
