import type { TravelTimes } from '../../travel/routes'
import type { Leg, Plan, PlanLimits, Stop } from '../plan'
import { describe, expect, it, vi } from 'vitest'
import { checkPlan, makeRoom, MAX_TRANSIT_LOOKUPS, measureAndCheck, measurePlan, onPlaceClock, planRequest, planSchema, planText, repairRequest } from '../plan'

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
		openingHours: null,
		hoursSource: 'none',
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
const errors = ({ issues }: Pick<ReturnType<typeof checkPlan>, 'issues'>) => issues.filter(issue => issue.severity === 'error').map(issue => issue.message)
const warnings = ({ issues }: Pick<ReturnType<typeof checkPlan>, 'issues'>) => issues.filter(issue => issue.severity === 'warning').map(issue => issue.message)

describe('checkPlan', () => {
	it('finds nothing wrong with a day that fits', () => {
		const day = plan([
			'2027-05-01',
			stop('Temple', '09:00', '10:00'),
			stop('Museum', '10:30', '12:00'),
		])

		expect(checkPlan(day, trip, [
			leg(1, 20, 1.5),
		]).issues).toEqual([])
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

	it('holds a way by public transport to the timetable, the wait included', () => {
		const day = plan([
			'2027-05-01',
			stop('Rossio', '09:00', '10:00'),
			stop('Belém', '10:30', '12:00', { arriveBy: 'transit' }),
		])
		const timetable = (minutes: number): Leg => ({
			...leg(1, minutes, null, 'transit'),
			measured: 'timetable',
			via: '10:01 to 10:41 on Vd, then 15E',
		})

		expect(checkPlan(day, trip, [
			timetable(30),
		]).issues).toEqual([])
		expect(errors(checkPlan(day, trip, [
			timetable(41),
		]))).toEqual([
			'"Rossio" to "Belém" by public transport takes 41 minutes from 10:00 by the timetable (10:01 to 10:41 on Vd, then 15E), but the plan leaves 30.',
		])
	})

	it('does not judge public transport without a timetable, and says why it has none', () => {
		const day = plan([
			'2027-05-01',
			stop('Tokyo', '09:00', '10:00'),
			stop('Kyoto', '12:30', '15:00', { arriveBy: 'transit' }),
			stop('Nara', '16:00', '17:00', { arriveBy: 'transit' }),
			stop('Osaka', '18:00', '19:00', { arriveBy: 'transit' }),
		])
		const checked = checkPlan(day, trip, [
			leg(1, null, null, 'transit'),
			{
				...leg(2, null, null, 'transit'),
				unasked: true,
			},
			// Minutes that are not from a timetable are never held against a way by public transport.
			leg(3, 330, 460, 'transit'),
		])

		expect(errors(checked)).toEqual([])
		expect(warnings(checked)).toEqual([
			'"Tokyo" to "Kyoto" by public transport is not checked against a timetable (none was found for it), so its 150 minutes are unchecked.',
			'"Kyoto" to "Nara" by public transport is not checked against a timetable (only the first 8 such ways of a plan are looked up), so its 60 minutes are unchecked.',
			'"Nara" to "Osaka" by public transport is not checked against a timetable (none was found for it), so its 60 minutes are unchecked.',
		])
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

	it('knows a booking under a shorter or longer name, but not under a different one', () => {
		const fixed = [
			{
				name: 'Dinner at Cervejaria Ramiro',
				date: '2027-05-01',
				start: '20:00',
				end: '21:30',
			},
		]
		const named = (name: string) => plan([
			'2027-05-01',
			stop(name, '20:00', '21:30', { fixed: true, kind: 'meal' }),
		])

		expect(errors(checkPlan(named('Cervejaria Ramiro'), { ...trip, fixed }, []))).toEqual([])
		expect(errors(checkPlan(named('Booked dinner at Cervejaria Ramiro, seafood'), { ...trip, fixed }, []))).toEqual([])
		expect(errors(checkPlan(named('Ramiro bar'), { ...trip, fixed }, []))).toEqual([
			'The booking "Dinner at Cervejaria Ramiro" on 2027-05-01, 20:00 to 21:30, is missing from the plan.',
			'"Ramiro bar" is marked as booked, but no such booking was given.',
		])
		expect(errors(checkPlan(named('Cervejaria Ramir'), { ...trip, fixed }, []))).toHaveLength(2)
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

// 2027-03-15 is a Monday, 2027-03-16 a Tuesday.
describe('opening hours in the check', () => {
	const lisbon: PlanLimits = {
		startDate: '2027-03-15',
		endDate: '2027-03-16',
		fixed: [],
		countryCode: 'PT',
	}
	const museumHours = { openingHours: 'Tu-Su 10:00-18:00', hoursSource: 'map' as const }

	it('says a stop is closed when its hours shut it out, with the hours', () => {
		const monday = plan([
			'2027-03-15',
			stop('Museu do Azulejo', '10:30', '12:00', museumHours),
		])

		const checked = checkPlan(monday, lisbon, [])

		expect(checked.issues.filter(issue => issue.kind === 'closed')).toEqual([
			{
				severity: 'error',
				kind: 'closed',
				date: '2027-03-15',
				name: 'Museu do Azulejo',
				start: '10:30',
				message: '"Museu do Azulejo" is closed for some or all of 10:30 to 12:00 on Monday 2027-03-15. Its opening hours (from the map): Tu-Su 10:00-18:00.',
			},
		])
		expect(checked.provisional).toEqual([])
	})

	it('finds nothing wrong on a day the stop is open, and says so when it stays past closing', () => {
		const tuesday = plan([
			'2027-03-16',
			stop('Museu do Azulejo', '10:30', '12:00', museumHours),
		])
		const late = plan([
			'2027-03-16',
			stop('Museu do Azulejo', '17:00', '18:30', museumHours),
		])

		expect(checkPlan(tuesday, lisbon, [])).toEqual({
			issues: [
				{ severity: 'warning', date: '2027-03-15', message: '2027-03-15 has no plan.' },
			],
			provisional: [],
		})
		expect(errors(checkPlan(late, lisbon, []))).toEqual([
			expect.stringContaining('is closed for some or all of 17:00 to 18:30 on Tuesday'),
		])
	})

	it('lists a stop with missing or unreadable hours as provisional, not as wrong', () => {
		const day = plan([
			'2027-03-15',
			stop('Miradouro', '09:00', '09:30'),
			stop('Tasca', '12:00', '13:00', { kind: 'meal', openingHours: 'lunch and dinner', hoursSource: 'map' }),
			stop('Castelo', '14:00', '15:00', { openingHours: 'Mo-Su 09:00-18:00', hoursSource: 'none' }),
		])

		const checked = checkPlan(day, lisbon, [])

		expect(errors(checked)).toEqual([])
		expect(checked.provisional).toEqual([
			{
				date: '2027-03-15',
				name: 'Miradouro',
				start: '09:00',
				end: '09:30',
			},
			{
				date: '2027-03-15',
				name: 'Tasca',
				start: '12:00',
				end: '13:00',
			},
			{
				date: '2027-03-15',
				name: 'Castelo',
				start: '14:00',
				end: '15:00',
			},
		])
	})

	it('never judges a booking by hours, closed or unknown', () => {
		const fixed = [
			{
				name: 'Museu do Azulejo',
				date: '2027-03-15',
				start: '10:30',
				end: '12:00',
			},
			{
				name: 'Fado night',
				date: '2027-03-15',
				start: '21:00',
				end: '23:00',
			},
		]
		const day = plan([
			'2027-03-15',
			stop('Museu do Azulejo', '10:30', '12:00', { ...museumHours, fixed: true }),
			stop('Fado night', '21:00', '23:00', {
				kind: 'activity',
				fixed: true,
				lat: null,
				lon: null,
			}),
		])

		const checked = checkPlan(day, { ...lisbon, fixed }, [])

		expect(errors(checked)).toEqual([])
		expect(checked.provisional).toEqual([])
	})

	it('does not ask a walk, a rest, the hotel or work for hours', () => {
		const day = plan([
			'2027-03-15',
			stop('Hotel', '08:00', '08:30', { kind: 'stay' }),
			stop('Along the river', '09:00', '10:00', { kind: 'travel' }),
			stop('Park bench', '10:00', '10:30', { kind: 'rest' }),
			stop('Call with Berlin', '11:00', '12:00', { kind: 'work' }),
		])

		expect(checkPlan(day, lisbon, []).provisional).toEqual([])
	})

	it('reads a public-holiday rule with the country, and leaves it unknown without one', () => {
		// 1 May is a public holiday in Portugal, and in 2026 a Friday.
		const holiday = plan([
			'2026-05-01',
			stop('Museu', '11:00', '12:00', { openingHours: 'Mo-Fr 10:00-18:00; PH off', hoursSource: 'official' }),
		])
		const may = { startDate: '2026-05-01', endDate: '2026-05-01', fixed: [] }

		expect(errors(checkPlan(holiday, { ...may, countryCode: 'PT' }, []))).toEqual([
			'"Museu" is closed for some or all of 11:00 to 12:00 on Friday 2026-05-01. Its opening hours (from its own page): Mo-Fr 10:00-18:00; PH off.',
		])
		expect(checkPlan(holiday, may, [])).toEqual({
			issues: [],
			provisional: [
				{
					date: '2026-05-01',
					name: 'Museu',
					start: '11:00',
					end: '12:00',
				},
			],
		})
	})
})

describe('hours from the map', () => {
	const noWays = async (): Promise<TravelTimes> => ({
		mode: 'walk',
		minutes: [],
		km: [],
		source: 'test',
		retrievedAt: '',
	})
	const lisbon: PlanLimits = { startDate: '2027-03-15', endDate: '2027-03-15', fixed: [] }

	it('looks up a located stop without hours, checks against what it found and hands back that plan', async () => {
		const day = plan([
			'2027-03-15',
			stop('Museu do Azulejo', '10:30', '12:00'),
		])
		const findHours = vi.fn(async () => 'Tu-Su 10:00-18:00')

		const checked = await measureAndCheck(day, lisbon, noWays, undefined, findHours)

		expect(findHours).toHaveBeenCalledWith({ name: 'Museu do Azulejo', lat: 25, lon: 121.5 }, 'missing')
		expect(checked.plan.days[0]!.stops[0]).toMatchObject({ openingHours: 'Tu-Su 10:00-18:00', hoursSource: 'map' })
		expect(errors(checked)).toEqual([
			expect.stringContaining('Its opening hours (from the map): Tu-Su 10:00-18:00.'),
		])
		expect(checked.provisional).toEqual([])
	})

	it('judges a stop by hours that may not be kept, and keeps them off the stop and out of every message', async () => {
		const day = plan([
			'2027-03-15',
			stop('Open Cafe', '09:00', '10:00'),
			stop('Museu do Azulejo', '10:30', '12:00'),
			stop('Odd Place', '13:00', '14:00'),
		])
		const said: Record<string, string> = {
			'Open Cafe': 'Mo-Su 08:00-20:00',
			'Museu do Azulejo': 'Tu-Su 10:00-18:00',
			'Odd Place': 'whenever',
		}
		const findHours = vi.fn(async ({ name }: { name: string }) => ({ text: said[name]!, by: 'Google Maps' }))

		const checked = await measureAndCheck(day, lisbon, noWays, undefined, findHours)

		// Closed is an issue that names who said so, without the hours.
		expect(errors(checked)).toEqual([
			'"Museu do Azulejo" is closed for some or all of 10:30 to 12:00 on Monday 2027-03-15, by Google Maps. place_details gives its hours.',
		])
		// Open is neither an issue nor unconfirmed; hours that cannot be read leave the stop unconfirmed.
		expect(checked.provisional.map(p => p.name)).toEqual(['Odd Place'])
		// Nothing of what was said is in what gets stored.
		const kept = JSON.stringify(checked)
		for (const text of Object.values(said))
			expect(kept).not.toContain(text)
		expect(checked.plan.days[0]!.stops.every(s => !s.openingHours)).toBe(true)
	})

	it('says on each stop whose word its hours are: the map, its own page, Google Maps or nobody', async () => {
		const day = plan([
			'2027-03-16',
			stop('From the map', '09:00', '10:00'),
			stop('From its page', '10:30', '11:30', { openingHours: 'Tu-Su 10:00-18:00', hoursSource: 'official' }),
			stop('From Google', '12:00', '13:00'),
			stop('From nobody', '14:00', '15:00'),
		])
		const findHours = vi.fn(async ({ name }: { name: string }, why: 'missing' | 'compare') => {
			if (why === 'compare')
				return undefined
			return name === 'From the map'
				? 'Mo-Su 08:00-20:00'
				: name === 'From Google'
					? { text: 'Mo-Su 11:00-22:00', by: 'Google Maps' }
					: undefined
		})

		const checked = await measureAndCheck(day, { ...lisbon, startDate: '2027-03-16', endDate: '2027-03-16' }, noWays, undefined, findHours)

		expect(checked.plan.days[0]!.stops.map(s => [s.name, s.hoursSource, s.openingHours])).toEqual([
			['From the map', 'map', 'Mo-Su 08:00-20:00'],
			['From its page', 'official', 'Tu-Su 10:00-18:00'],
			// Whose hours they were is kept; the hours are not.
			['From Google', 'google', null],
			['From nobody', 'none', null],
		])
		expect(errors(checked)).toEqual([])
		expect(checked.provisional.map(p => p.name)).toEqual(['From nobody'])
		const text = planText(checked.plan)
		expect(text).toContain('From the map [open Mo-Su 08:00-20:00, map]')
		expect(text).toContain('From its page (walk) [open Tu-Su 10:00-18:00, its own page]')
		expect(text).toContain('From Google (walk) [hours checked at Google Maps, not kept]')
		expect(text).toMatch(/From nobody \(walk\)$/)
		expect(text).not.toContain('11:00-22:00')
	})

	it('does not take a draft\'s word that Google confirmed a stop', async () => {
		const claimed = plan([
			'2027-03-16',
			stop('Claimed', '09:00', '10:00', { hoursSource: 'google', openingHours: '24/7' }),
		])
		const day = { ...lisbon, startDate: '2027-03-16', endDate: '2027-03-16' }

		// The check alone: nothing stands beside the stop, so nothing confirms it.
		expect(checkPlan(claimed, day, []).provisional.map(p => p.name)).toEqual(['Claimed'])

		// With the lookup: the claim is dropped and the stop is asked for again.
		const nothing = vi.fn(async () => undefined)
		const checked = await measureAndCheck(claimed, day, noWays, undefined, nothing)
		expect(nothing).toHaveBeenCalledWith(expect.objectContaining({ name: 'Claimed' }), 'missing')
		expect(checked.plan.days[0]!.stops[0]).toMatchObject({ hoursSource: 'none', openingHours: null })
		expect(checked.provisional.map(p => p.name)).toEqual(['Claimed'])
	})

	it('leaves a stop provisional when the map has nothing or the lookup fails', async () => {
		const day = plan([
			'2027-03-15',
			stop('A', '10:00', '11:00'),
			stop('B', '11:30', '12:00'),
		])
		const findHours = vi.fn<(stop: { name: string }) => Promise<string | undefined>>()
			.mockResolvedValueOnce(undefined)
			.mockRejectedValueOnce(new Error('busy'))

		const checked = await measureAndCheck(day, lisbon, noWays, undefined, findHours)

		expect(checked.plan).toEqual(day)
		expect(checked.provisional.map(entry => entry.name)).toEqual(['A', 'B'])
	})

	it('does not ask for a stop that has hours, has no position, is booked or has no doors', async () => {
		const fixed = [
			{
				name: 'Tour',
				date: '2027-03-15',
				start: '15:00',
				end: '16:00',
			},
		]
		const day = plan([
			'2027-03-15',
			stop('Has hours', '09:00', '10:00', { openingHours: '24/7', hoursSource: 'map' }),
			stop('Nowhere', '10:00', '11:00', { lat: null, lon: null }),
			stop('Hotel', '12:00', '13:00', { kind: 'stay' }),
			stop('Tour', '15:00', '16:00', { fixed: true }),
		])
		const findHours = vi.fn(async () => 'Mo off')

		await measureAndCheck(day, { ...lisbon, fixed }, noWays, undefined, findHours)

		expect(findHours).not.toHaveBeenCalled()
	})

	it('asks for at most ten stops of a plan', async () => {
		const stops = Array.from({ length: 14 }, (_, i) => stop(`Sight ${i}`, `${String(8 + i).padStart(2, '0')}:00`, `${String(8 + i).padStart(2, '0')}:30`))
		const findHours = vi.fn(async () => undefined)

		const checked = await measureAndCheck(plan(['2027-03-15', ...stops]), lisbon, noWays, undefined, findHours)

		expect(findHours).toHaveBeenCalledTimes(10)
		expect(checked.provisional).toHaveLength(14)
	})

	it('shares the ten lookups between the days, so the last day is not left without any', async () => {
		const day = (date: string) => [
			date,
			...Array.from({ length: 8 }, (_, i) => stop(`${date} sight ${i}`, `${String(8 + i).padStart(2, '0')}:00`, `${String(8 + i).padStart(2, '0')}:30`)),
		] as [string, ...Stop[]]
		const findHours = vi.fn(async (_stop: { name: string }) => undefined)

		await measureAndCheck(plan(day('2027-03-13'), day('2027-03-14'), day('2027-03-15')), { ...lisbon, endDate: '2027-03-15' }, noWays, undefined, findHours)

		const perDay = (date: string) => findHours.mock.calls.filter(([asked]) => asked.name.startsWith(date)).length
		expect(findHours).toHaveBeenCalledTimes(10)
		expect([
			perDay('2027-03-13'),
			perDay('2027-03-14'),
			perDay('2027-03-15'),
		]).toEqual([4, 3, 3])
	})

	it('stops asking once the plan is called off', async () => {
		const day = plan([
			'2027-03-15',
			stop('A', '10:00', '11:00'),
			stop('B', '11:30', '12:00'),
		])
		const calledOff = new AbortController()
		const findHours = vi.fn(async () => {
			calledOff.abort()
			return undefined
		})

		await expect(measureAndCheck(day, lisbon, noWays, calledOff.signal, findHours)).rejects.toThrow()
		expect(findHours).toHaveBeenCalledTimes(1)
	})
})

describe('makeRoom', () => {
	it('moves later stops by just as much as a way needs, and says so', () => {
		const day = plan([
			'2027-05-01',
			stop('Temple', '09:00', '10:00'),
			stop('Museum', '10:10', '11:00'),
			stop('Lunch', '11:30', '12:30', { kind: 'meal' }),
		])

		const { plan: roomy, moved } = makeRoom(day, [
			leg(1, 25, 2),
			leg(2, 10, 1),
		])

		expect(moved).toEqual(['2027-05-01'])
		expect(roomy.days[0]!.stops.map(s => [s.start, s.end])).toEqual([
			['09:00', '10:00'],
			['10:25', '11:15'],
			['11:30', '12:30'],
		])
		expect(roomy.assumptions.at(-1)).toContain('2027-05-01')
		expect(errors(checkPlan(roomy, trip, [
			leg(1, 25, 2),
			leg(2, 10, 1),
		]))).toEqual([])
	})

	it('leaves a day alone when a booking would have to move, or the day would run past midnight', () => {
		const booked = plan([
			'2027-05-01',
			stop('Temple', '09:00', '10:00'),
			stop('Dinner', '10:10', '11:00', { fixed: true }),
		])
		const late = plan([
			'2027-05-01',
			stop('Bar', '22:00', '23:00'),
			stop('Club', '23:10', '23:55'),
		])

		expect(makeRoom(booked, [
			leg(1, 30, 2),
		])).toEqual({ plan: booked, moved: [] })
		expect(makeRoom(late, [
			leg(1, 30, 2),
		])).toEqual({ plan: late, moved: [] })
	})

	it('leaves a route that goes back and forth to the planner: no stop moved over 30 minutes, no day over 45', () => {
		const far = plan([
			'2027-05-01',
			stop('Temple', '09:00', '10:00'),
			stop('Museum', '10:00', '11:00'),
		])
		const crossed = plan([
			'2027-05-01',
			stop('A', '09:00', '10:00'),
			stop('B', '10:00', '11:00'),
			stop('C', '11:25', '12:00'),
		])

		expect(makeRoom(far, [
			leg(1, 31, 2),
		]).moved).toEqual([])
		expect(makeRoom(far, [
			leg(1, 30, 2),
		]).moved).toEqual(['2027-05-01'])
		expect(makeRoom(crossed, [
			leg(1, 25, 2),
			leg(2, 50, 4),
		]).moved).toEqual([])
	})

	it('never moves a stop for a way by public transport that no timetable measured', () => {
		const day = plan([
			'2027-05-01',
			stop('Temple', '09:00', '10:00'),
			stop('Museum', '10:10', '11:00', { arriveBy: 'transit' }),
		])

		expect(makeRoom(day, [
			leg(1, 40, null, 'transit'),
		]).moved).toEqual([])
	})

	it('does not leave later on a way whose time a timetable gave for the old departure', () => {
		const day = plan([
			'2027-05-01',
			stop('Temple', '09:00', '10:00'),
			stop('Museum', '10:10', '11:00'),
			stop('Beach', '11:30', '14:00', { arriveBy: 'transit' }),
		])
		// The bus was read for leaving the museum at 11:00; moved to 11:15, that bus may be gone.
		const bus = {
			...leg(2, 25, null, 'transit'),
			measured: 'timetable' as const,
		}

		expect(makeRoom(day, [
			leg(1, 25, 2),
			bus,
		])).toEqual({ plan: day, moved: [] })
		expect(makeRoom(day, [
			leg(1, 5, 1),
			bus,
		]).moved).toEqual([])
	})

	it('keeps what was found about a stop\'s hours on the moved stop', () => {
		const day = plan([
			'2027-05-01',
			stop('Temple', '09:00', '10:00'),
			stop('Museum', '10:10', '11:00'),
		])
		const notes = new Map<Stop, string>([
			[day.days[0]!.stops[1]!, 'Mo-Su 10:00-18:00'],
		])

		const { plan: roomy } = makeRoom(day, [
			leg(1, 30, 2),
		], [notes])

		expect(notes.get(roomy.days[0]!.stops[1]!)).toBe('Mo-Su 10:00-18:00')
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

	it('measures several days at once, and no more than four at a time', async () => {
		let under = 0
		let most = 0
		const measure = vi.fn(async (points: unknown[], mode: TravelTimes['mode']) => {
			most = Math.max(most, ++under)
			await new Promise(resolve => setTimeout(resolve, 5))
			under--
			return matrix(mode, points.length)
		})
		const days = planSchema.parse({
			days: Array.from({ length: 8 }, (_, i) => ({
				date: `2027-05-0${i + 1}`,
				theme: '',
				stops: [
					stop('A', '09:00', '10:00'),
					stop('B', '11:00', '12:00'),
				],
			})),
			assumptions: [],
			unknowns: [],
		})

		const legs = await measurePlan(days, measure)

		expect(measure).toHaveBeenCalledTimes(8)
		expect(most).toBe(4)
		expect(legs.map(leg => leg.date)).toEqual(days.days.map(day => day.date))
	})

	it('measures each day once per way of moving on the streets, and never public transport as a drive', async () => {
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

	it('looks a way by public transport up in the timetable, leaving when the stop before ends', async () => {
		const measure = vi.fn(async (points: unknown[], mode: TravelTimes['mode']) => matrix(mode, points.length))
		const connect = vi.fn(async () => ({ minutes: 41, via: '10:01 to 10:41 on 15E' }))
		const day = plan([
			'2027-05-01',
			stop('A', '09:00', '10:00', { lat: 38.7, lon: -9.1 }),
			stop('B', '11:00', '12:00', { arriveBy: 'transit', lat: 38.6, lon: -9.2 }),
		])

		const legs = await measurePlan(day, measure, undefined, connect)

		expect(measure).not.toHaveBeenCalled()
		expect(connect.mock.calls).toEqual([
			[
				{
					from: { lat: 38.7, lon: -9.1 },
					to: { lat: 38.6, lon: -9.2 },
					at: '2027-05-01T10:00',
				},
			],
		])
		expect(legs).toEqual([
			{
				date: '2027-05-01',
				stop: 1,
				from: 'A',
				to: 'B',
				mode: 'transit',
				minutes: 41,
				km: null,
				measured: 'timetable',
				via: '10:01 to 10:41 on 15E',
			},
		])
	})

	it('leaves a way by public transport unmeasured without a timetable, with none found or when the lookup fails', async () => {
		const measure = vi.fn(async (points: unknown[], mode: TravelTimes['mode']) => matrix(mode, points.length))
		const day = plan([
			'2027-05-01',
			stop('A', '09:00', '10:00'),
			stop('B', '11:00', '12:00', { arriveBy: 'transit' }),
		])
		const unmeasured = [
			{
				date: '2027-05-01',
				stop: 1,
				from: 'A',
				to: 'B',
				mode: 'transit',
				minutes: null,
				km: null,
			},
		]

		expect(await measurePlan(day, measure)).toEqual(unmeasured)
		expect(await measurePlan(day, measure, undefined, async () => undefined)).toEqual(unmeasured)
		expect(await measurePlan(day, measure, undefined, async () => {
			throw new Error('no data')
		})).toEqual(unmeasured)
		expect(measure).not.toHaveBeenCalled()
	})

	it('looks up the first eight ways by public transport of a plan and names the rest as not asked', async () => {
		const connect = vi.fn(async () => ({ minutes: 20, via: 'U1' }))
		const stops = (date: string): [string, ...Stop[]] => [
			date,
			stop('Hotel', '08:00', '09:00'),
			...Array.from({ length: 5 }, (_, i) => stop(`Stop ${i}`, `${10 + i}:00`, `${10 + i}:30`, { arriveBy: 'transit' })),
		]
		const days = plan(stops('2027-05-01'), stops('2027-05-02'))

		const legs = await measurePlan(days, async (points, mode) => matrix(mode, points.length), undefined, connect)

		expect(connect).toHaveBeenCalledTimes(MAX_TRANSIT_LOOKUPS)
		expect(legs.map(l => l.measured ?? (l.unasked
			? 'unasked'
			: 'none'))).toEqual([
			...Array.from({ length: 8 }).fill('timetable'),
			'unasked',
			'unasked',
		])
		expect(legs.slice(8)).toEqual([
			{
				date: '2027-05-02',
				stop: 4,
				from: 'Stop 2',
				to: 'Stop 3',
				mode: 'transit',
				minutes: null,
				km: null,
				unasked: true,
			},
			{
				date: '2027-05-02',
				stop: 5,
				from: 'Stop 3',
				to: 'Stop 4',
				mode: 'transit',
				minutes: null,
				km: null,
				unasked: true,
			},
		])
		expect(errors(checkPlan(days, { ...trip, endDate: '2027-05-02' }, legs))).toEqual([])
		expect(warnings(checkPlan(days, { ...trip, endDate: '2027-05-02' }, legs)).filter(message => message.includes('public transport'))).toEqual([
			'"Stop 2" to "Stop 3" by public transport is not checked against a timetable (only the first 8 such ways of a plan are looked up), so its 30 minutes are unchecked.',
			'"Stop 3" to "Stop 4" by public transport is not checked against a timetable (only the first 8 such ways of a plan are looked up), so its 30 minutes are unchecked.',
		])
	})

	it('asks no timetable once the plan is called off', async () => {
		const calledOff = new AbortController()
		const connect = vi.fn(async () => {
			calledOff.abort(new Error('canceled'))
			return { minutes: 20, via: 'U1' }
		})
		const day = plan([
			'2027-05-01',
			stop('A', '09:00', '10:00'),
			stop('B', '11:00', '12:00', { arriveBy: 'transit' }),
			stop('C', '13:00', '14:00', { arriveBy: 'transit' }),
		])

		await expect(measurePlan(day, async (points, mode) => matrix(mode, points.length), calledOff.signal, connect)).rejects.toThrow('canceled')
		expect(connect).toHaveBeenCalledTimes(1)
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
	it('moves stops in code when only the time to get there is short, so no repair is needed', async () => {
		const day = plan([
			'2027-05-01',
			stop('Temple', '09:00', '10:00'),
			stop('Museum', '10:05', '11:00'),
		])
		const measure = vi.fn(async (_points: unknown[], mode: TravelTimes['mode']) => ({
			mode,
			minutes: [
				[0, 20],
				[20, 0],
			],
			km: [
				[0, 1.5],
				[1.5, 0],
			],
			source: 'test',
			retrievedAt: '',
		}))

		const found = await measureAndCheck(day, trip, measure)

		expect(errors(found)).toEqual([])
		expect(found.plan.days[0]!.stops[1]!.start).toBe('10:20')
	})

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

	it('names a closed stop with its hours, so the planner can move it', () => {
		const monday = plan([
			'2027-03-15',
			stop('Museu do Azulejo', '10:30', '12:00', { openingHours: 'Tu-Su 10:00-18:00', hoursSource: 'map' }),
		])
		const { issues } = checkPlan(monday, { startDate: '2027-03-15', endDate: '2027-03-15', fixed: [] }, [])

		const text = repairRequest('A day in Lisbon.', monday, issues)

		expect(text).toContain('- 2027-03-15: "Museu do Azulejo" is closed for some or all of 10:30 to 12:00 on Monday 2027-03-15. Its opening hours (from the map): Tu-Su 10:00-18:00.')
		expect(text).toContain('A stop that is closed moves to a time or a day when its hours say it is open')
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

describe('onPlaceClock', () => {
	const work = {
		name: 'Work',
		date: '2027-01-11',
		start: '09:00',
		end: '17:00',
	}

	it('leaves a booking that names no clock as it is', () => {
		expect(onPlaceClock(work, 'Asia/Taipei')).toEqual([work])
	})

	it('ends a block at the day\'s last minute when it runs to midnight there', () => {
		expect(onPlaceClock({ ...work, timezone: 'Europe/Berlin' }, 'Asia/Taipei')).toEqual([
			{
				name: 'Work',
				date: '2027-01-11',
				start: '16:00',
				end: '23:59',
			},
		])
	})

	it('makes two of a block that runs over midnight there, a day each', () => {
		expect(onPlaceClock({
			...work,
			start: '12:00',
			end: '20:00',
			timezone: 'Europe/Berlin',
		}, 'Asia/Taipei')).toEqual([
			{
				name: 'Work',
				date: '2027-01-11',
				start: '19:00',
				end: '23:59',
			},
			{
				name: 'Work',
				date: '2027-01-12',
				start: '00:00',
				end: '03:00',
			},
		])
	})

	it('puts a block on the day before when the place is behind', () => {
		expect(onPlaceClock({
			...work,
			start: '02:00',
			end: '05:00',
			timezone: 'Europe/Berlin',
		}, 'America/New_York')).toEqual([
			{
				name: 'Work',
				date: '2027-01-10',
				start: '20:00',
				end: '23:00',
			},
		])
	})

	it('answers nothing for a zone that does not exist, here or there, or a block that ends before it starts', () => {
		expect(onPlaceClock({ ...work, timezone: 'Europe/Nowhere' }, 'Asia/Taipei')).toBeUndefined()
		expect(onPlaceClock({ ...work, timezone: 'Europe/Berlin' }, 'Asia/Nowhere')).toBeUndefined()
		expect(onPlaceClock({
			...work,
			start: '17:00',
			end: '09:00',
			timezone: 'Europe/Berlin',
		}, 'Asia/Taipei')).toBeUndefined()
	})
})

describe('working time in a plan', () => {
	it('holds two blocks of work on one day, each to its own hours', () => {
		const blocks = [
			{
				name: 'Work',
				date: '2027-05-01',
				start: '00:00',
				end: '03:00',
			},
			{
				name: 'Work',
				date: '2027-05-01',
				start: '19:00',
				end: '23:59',
			},
		]
		const day = (late: string) => plan([
			'2027-05-01',
			stop('Work', '00:00', '03:00', { kind: 'work' }),
			stop('Temple', '10:00', '11:00'),
			stop('Work', late, '23:59', { kind: 'work' }),
		])
		const ways = [
			leg(1, 20, 1.5),
			leg(2, 20, 1.5),
		]

		expect(checkPlan(day('19:00'), { ...trip, fixed: blocks }, ways).issues).toEqual([])
		expect(errors(checkPlan(day('20:00'), { ...trip, fixed: blocks }, ways))).not.toEqual([])
	})

	it('warns about working time nobody gave hours for, and finds nothing wrong with it otherwise', () => {
		const day = plan([
			'2027-05-01',
			stop('Temple', '09:00', '10:00'),
			stop('Work', '13:00', '17:00', { kind: 'work' }),
		])
		const checked = checkPlan(day, trip, [
			leg(1, 20, 1.5),
		])

		expect(errors(checked)).toEqual([])
		expect(warnings(checked)).toEqual(['"Work" is working time that was not given with its hours, so nothing holds it to 13:00 to 17:00.'])
	})
})
