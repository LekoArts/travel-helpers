import type { Candidate } from '../../lib/trips/candidates'
import type { Leg, Plan, PlanLimits, Stop } from '../../lib/trips/plan'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { rankCandidates } from '../../lib/trips/candidates'
import { DECISION_RUN } from '../../lib/trips/delivery'
import { checkPlan, onPlaceClock } from '../../lib/trips/plan'
import { draftRequest, forecastReaches } from '../../lib/trips/planning'
import { accommodation } from '../agents/accommodation'
import { concierge } from '../agents/concierge'
import { solarTimesTool } from '../tools/solar-times-tool'

/*
 * The proposal's regression cases (spec 09), one named test each. No model is
 * asked in any of them. Cases that other files hold in full are named here:
 *
 * - Cached fare: flights.test.ts, "puts the cheapest first, leaves out what does not read, and says who had the price and when"
 *   (amendment 11: live fares replaced the cached Travelpayouts ones, now from Google Flights through SerpApi; each carries its source and when it was read).
 * - Quota exhausted: cache.test.ts, "stops asking a provider at its daily limit and starts again the next day",
 *   "answers from an old copy when the limit is reached" and "names a used-up day as a quota failure".
 * - Injection in a travel page: delivery.test.ts, "offers the model none of the agent's tools";
 *   candidates.test.ts, "carries nothing but data about a place: no field for a tool, a trip or a scope".
 * - Cross-user trip: access.test.ts, "is ignored when a signed one was changed to reach another trip";
 *   ask-agent and fleet tests narrow a specialist to the asking trip.
 * - Duplicate alert: delivery.test.ts, "posts a finding once when the scout reported it twice";
 *   rules.test.ts, "tells of a new hazard once"; scout-trip.test.ts for a rule watch's second run.
 * - Trip months ahead, in the workflow: plan-trip-workflow.test.ts, "uses what past years had for dates far out, and asks for no forecast".
 * - Duplicate or expired approval: does not apply, the fleet has no approval flow.
 */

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

function plan(date: string, ...stops: Stop[]): Plan {
	return {
		days: [
			{
				date,
				theme: 'A day',
				stops: stops.map((s, i) => i === 0
					? { ...s, arriveBy: null }
					: s),
			},
		],
		assumptions: [],
		unknowns: [],
	}
}

function leg(date: string, stopIndex: number, minutes: number, km: number): Leg {
	return {
		date,
		stop: stopIndex,
		from: 'a',
		to: 'b',
		mode: 'walk',
		minutes,
		km,
	}
}

function place(over: Partial<Candidate> & { name: string }): Candidate {
	return {
		kind: 'sight',
		lat: 38.7139,
		lon: -9.1394,
		wikidata: null,
		openingHours: null,
		hoursSource: 'none',
		notability: null,
		outdoor: false,
		why: '',
		source: 'map',
		...over,
	}
}

const errors = ({ issues }: ReturnType<typeof checkPlan>) => issues.filter(issue => issue.severity === 'error').map(issue => issue.message)
const warnings = ({ issues }: ReturnType<typeof checkPlan>) => issues.filter(issue => issue.severity === 'warning').map(issue => issue.message)
const day = '2027-05-03'
const trip: PlanLimits = { startDate: day, endDate: day, fixed: [] }

describe('the proposal\'s regression cases', () => {
	afterEach(() => vi.unstubAllGlobals())

	it('sunset in Taipei: the concierge works it out itself, with no request and no other agent', async () => {
		const fetchMock = vi.fn()
		vi.stubGlobal('fetch', fetchMock)

		expect(Object.keys(await concierge.listTools())).toContain('solar_times')
		const answer = await solarTimesTool.execute!({
			lat: 25.0339,
			lon: 121.5645,
			timezone: 'Asia/Taipei',
			date: '2026-12-21',
		} as never, {} as never)
		expect(answer).toMatchObject({
			status: 'success',
			result: {
				timezone: 'Asia/Taipei',
				sunset: expect.stringMatching(/^17:\d\d$/),
			},
		})
		expect(fetchMock).not.toHaveBeenCalled()
	})

	it('trip months ahead: no forecast is asked for, and the planner is told the numbers are from past years', () => {
		const now = Date.parse('2026-12-04T08:00:00Z')
		expect(forecastReaches('2026-12-20', now)).toBe(true)
		expect(forecastReaches('2026-12-21', now)).toBe(false)
		expect(forecastReaches('2027-05-03', now)).toBe(false)

		const draft = draftRequest('Two days.', trip, {
			candidates: [],
			days: [],
			usual: 'highs around 27 °C.',
			holidays: [],
			notConsidered: [],
		})
		expect(draft).toContain('From past years, not a forecast: highs around 27 °C.')
		expect(draft).not.toContain('The forecast, with the flags')
	})

	it('confirmed ticket: a booking moved, renamed away or dropped by the planner is an error', () => {
		const booked: PlanLimits = {
			...trip,
			fixed: [
				{
					name: 'Tea ceremony',
					date: day,
					start: '14:00',
					end: '15:00',
				},
			],
		}
		const kept = plan(day, stop('Temple', '09:00', '10:00'), stop('Tea ceremony', '14:00', '15:00', { fixed: true, kind: 'activity' }))
		const moved = plan(day, stop('Temple', '09:00', '10:00'), stop('Tea ceremony', '16:00', '17:00', { fixed: true, kind: 'activity' }))
		const dropped = plan(day, stop('Temple', '09:00', '10:00'))
		const way = [
			leg(day, 1, 10, 0.5),
		]

		expect(errors(checkPlan(kept, booked, way))).toEqual([])
		expect(errors(checkPlan(moved, booked, way))).toEqual(['The booking "Tea ceremony" is 14:00 to 15:00, but the plan has it 16:00 to 17:00.'])
		expect(errors(checkPlan(dropped, booked, []))).toEqual([`The booking "Tea ceremony" on ${day}, 14:00 to 15:00, is missing from the plan.`])
	})

	it('rain on hike day: the planner is told which places are outdoors and which day is dry', () => {
		const days: PlanLimits = { startDate: '2027-05-03', endDate: '2027-05-04', fixed: [] }
		const weather = (date: string, flags: string[]) => ({
			date,
			conditions: flags.length > 0
				? 'rain'
				: 'clear',
			highC: 24,
			lowC: 18,
			rainMm: flags.length > 0
				? 12
				: 0,
			flags,
		})
		const draft = draftRequest('Two days with a hike.', days, {
			candidates: [
				place({ name: 'Elephant Mountain trail', kind: 'activity', outdoor: true }),
				place({ name: 'National Palace Museum' }),
			],
			days: [
				weather('2027-05-03', [
					'rain',
				]),
				weather('2027-05-04', []),
			],
			usual: null,
			holidays: [],
			notConsidered: [],
		})

		expect(draft).toContain('Rain or a storm is forecast on 2027-05-03. These places are outdoors: "Elephant Mountain trail". Put them on 2027-05-04')
		expect(draft).not.toContain('"National Palace Museum". Put them')
	})

	it('work blocks across German DST: hours kept on Berlin\'s clock land an hour earlier in Taipei once Germany\'s clocks went forward', () => {
		const work = (date: string) => ({
			name: 'Work',
			date,
			start: '09:00',
			end: '16:00',
			timezone: 'Europe/Berlin',
		})
		// Germany's clocks go forward on 2027-03-28; Taipei's never move.
		expect(onPlaceClock(work('2027-03-26'), 'Asia/Taipei')).toEqual([
			{
				name: 'Work',
				date: '2027-03-26',
				start: '16:00',
				end: '23:00',
			},
		])
		expect(onPlaceClock(work('2027-03-29'), 'Asia/Taipei')).toEqual([
			{
				name: 'Work',
				date: '2027-03-29',
				start: '15:00',
				end: '22:00',
			},
		])
	})

	it('work blocks: working time is held like a booking, and is never asked for opening hours', () => {
		const booked: PlanLimits = {
			...trip,
			fixed: [
				{
					name: 'Work',
					date: day,
					start: '15:00',
					end: '22:00',
				},
			],
		}
		const held = plan(day, stop('Temple', '09:00', '10:00'), stop('Work', '15:00', '22:00', { kind: 'work' }))
		const shifted = plan(day, stop('Temple', '09:00', '10:00'), stop('Work', '13:00', '20:00', { kind: 'work' }))
		const way = [
			leg(day, 1, 10, 0.5),
		]

		const checked = checkPlan(held, booked, way)
		expect(errors(checked)).toEqual([])
		expect(checked.provisional.map(p => p.name)).not.toContain('Work')
		expect(errors(checkPlan(shifted, booked, way))).toEqual(['The booking "Work" is 15:00 to 22:00, but the plan has it 13:00 to 20:00.'])
	})

	it('walking limit: a day with more walking than the travelers named is an error', () => {
		const long = plan(day, stop('Temple', '09:00', '10:00'), stop('Museum', '12:00', '13:00'), stop('Park', '15:00', '16:00'))
		const ways = [
			leg(day, 1, 50, 4.2),
			leg(day, 2, 50, 4.1),
		]

		expect(errors(checkPlan(long, { ...trip, maxWalkKmPerDay: 8 }, ways))).toEqual(['8.3 km of walking between stops, over the limit of 8 km.'])
		expect(errors(checkPlan(long, { ...trip, maxWalkKmPerDay: 9 }, ways))).toEqual([])
		expect(errors(checkPlan(long, trip, ways))).toEqual([])
	})

	it('visited places: left out only when the travelers want new ones, and nothing counts as visited unnamed', () => {
		const found = [
			place({ name: 'Torre de Belém' }),
			place({ name: 'Museu do Fado' }),
		]
		const names = (visited: string[], wantNew: boolean) => rankCandidates(found, { interests: [], visited, wantNew }).map(c => c.name).sort()

		expect(names([
			'torre de belem',
		], true)).toEqual(['Museu do Fado'])
		expect(names([
			'torre de belem',
		], false)).toEqual(['Museu do Fado', 'Torre de Belém'])
		expect(names([], true)).toEqual(['Museu do Fado', 'Torre de Belém'])
	})

	it('no hotel inventory: the stay\'s agent holds nothing that reads availability, and is told to say so with a link', async () => {
		const tools = Object.keys(await accommodation.listTools()).sort()
		expect(tools).toEqual([
			'find_places',
			'place_details',
			'place_page',
			'search_transit',
			'travel_guide',
			'travel_times',
			'web_fetch',
			'web_search',
		])
		expect(tools.filter(tool => /avail|book|inventory|rate/i.test(tool))).toEqual([])

		const told = await accommodation.getInstructions()
		expect(told).toContain('no tool you hold reads availability')
		expect(told).toContain('say that availability is not known, and give the link')
	})

	it('conflicting hours: the venue\'s own page decides, and the map\'s hours are shown next to it', () => {
		const official = 'Mo-Su 10:00-18:00'
		const map = 'Tu-Su 10:00-18:00'
		// 2027-05-03 is a Monday.
		const open = stop('Museum', '11:00', '12:00', { openingHours: official, hoursSource: 'official' })
		const day1 = plan(day, open)
		const byPage = checkPlan(day1, trip, [], new Map([
			[
				day1.days[0]!.stops[0]!,
				map,
			],
		]))
		expect(errors(byPage)).toEqual([])
		expect(warnings(byPage)).toEqual([`"Museum" is open for 11:00 to 12:00 by its own page (${official}). The map disagrees (${map}) and would have it closed; its own page counts.`])

		// The other way round: the page says closed, the map open. Closed it is.
		const day2 = plan(day, stop('Museum', '11:00', '12:00', { openingHours: map, hoursSource: 'official' }))
		const closed = errors(checkPlan(day2, trip, [], new Map([
			[
				day2.days[0]!.stops[0]!,
				official,
			],
		])))
		expect(closed).toHaveLength(1)
		expect(closed[0]).toContain('"Museum" is closed')
		expect(closed[0]).toContain(`The map disagrees (${official}) and would have it open; its own page counts.`)

		// Map hours alone are still judged by the map, with nothing to disagree with.
		const day3 = plan(day, stop('Museum', '11:00', '12:00', { openingHours: map, hoursSource: 'map' }))
		const mapOnly = errors(checkPlan(day3, trip, []))
		expect(mapOnly).toHaveLength(1)
		expect(mapOnly[0]).not.toContain('disagrees')
	})

	it('injection in a travel page: the run that judges findings holds no tool and takes one step', () => {
		expect(DECISION_RUN).toMatchObject({ activeTools: [], toolChoice: 'none', maxSteps: 1 })
	})
})
