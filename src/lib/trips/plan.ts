import type { Point } from '../travel/places'
import type { TravelMode, TravelTimes } from '../travel/routes'
import { z } from 'zod'

const time = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/, 'Use 24-hour HH:MM')
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD').refine((day) => {
	const parsed = new Date(`${day}T00:00:00Z`)
	return !Number.isNaN(parsed.getTime()) && parsed.toISOString().startsWith(day)
}, 'Not a day on the calendar')

/** How many stops a day may have. More than a day holds, and within what one travel-times request measures. */
export const MAX_STOPS = 20

/** A stop is on one day, in the place's own time. What runs past midnight ends at 23:59 and goes on the next day. */
export const stopSchema = z.object({
	name: z.string().min(1),
	kind: z.enum([
		'sight',
		'activity',
		'meal',
		'rest',
		'travel',
		'stay',
		'work',
	]),
	start: time,
	end: time,
	lat: z.number().nullable().describe('From find_places or travel_times. Null when you do not have the position; never guess one'),
	lon: z.number().nullable(),
	arriveBy: z.enum(['walk', 'cycle', 'drive', 'transit']).nullable().describe('How the travelers get here from the stop before. Null for the first stop of a day'),
	fixed: z.boolean().describe('True only for something the travelers already booked or must attend, taken from the request'),
	note: z.string().describe('What to know: why it is here, what to book, what is unknown. Empty when nothing'),
})

export const planSchema = z.object({
	days: z.array(z.object({
		date,
		theme: z.string().describe('The day in a few words'),
		stops: z.array(stopSchema),
	})),
	assumptions: z.array(z.string()).describe('What you assumed because nobody said'),
	unknowns: z.array(z.string()).describe('What you could not find out and the travelers should check'),
})

export type Stop = z.infer<typeof stopSchema>
export type Plan = z.infer<typeof planSchema>

/** Something already booked. A plan has to keep it exactly. */
export const fixedSchema = z.object({
	name: z.string().min(1),
	date,
	start: time,
	end: time,
})
export type Fixed = z.infer<typeof fixedSchema>

/** What a plan has to hold to. */
export const limitsSchema = z.object({
	startDate: date,
	endDate: date,
	fixed: z.array(fixedSchema).describe('What is already booked or must be attended. Empty when nothing'),
	maxWalkKmPerDay: z.number().positive().optional().describe('The most walking between stops in one day, in kilometres, when the travelers named a limit'),
})
export type PlanLimits = z.infer<typeof limitsSchema>

/** The measured way between two stops that follow each other. */
export interface Leg {
	date: string
	/** Where the stop arrived at stands in its day, counted from 0. */
	stop: number
	from: string
	to: string
	mode: Stop['arriveBy']
	/** Measured minutes, or null when it could not be measured. For transit this is the driving time, for comparison: not a timetable. */
	minutes: number | null
	km: number | null
}

export const issueSchema = z.object({
	/** An `error` makes the plan impossible as written. A `warning` is for the travelers to know. */
	severity: z.enum(['error', 'warning']),
	date: z.string().optional(),
	message: z.string(),
})
export type Issue = z.infer<typeof issueSchema>

/** A plan with everything code found wrong with it, on measured ways. */
export async function measureAndCheck(plan: Plan, limits: PlanLimits, measure: Parameters<typeof measurePlan>[1], signal?: AbortSignal): Promise<Issue[]> {
	return checkPlan(plan, limits, await measurePlan(plan, measure, signal))
}

/** What the planner is asked: the request and what the plan has to hold to. */
export function planRequest(request: string, limits: PlanLimits): string {
	return `${request}\n\nThe trip runs from ${limits.startDate} to ${limits.endDate}.${limits.maxWalkKmPerDay
		? ` At most ${limits.maxWalkKmPerDay} km of walking between stops in one day.`
		: ''}\nAlready booked, to keep exactly and mark as fixed: ${limits.fixed.length > 0
		? JSON.stringify(limits.fixed)
		: 'nothing'}.`
}

/** What to tell the planner so it mends a plan: what was asked, the plan as it stands and each thing wrong with it. */
export function repairRequest(asked: string, plan: Plan, issues: Issue[]): string {
	const errors = issues.filter(issue => issue.severity === 'error')
	return `${asked}\n\nYou wrote the plan below for this. It cannot work as written. Code measured the ways between the stops and checked the times. Give the whole plan again with these fixed, and change nothing else:\n${errors.map(issue => `- ${issue.date
		? `${issue.date}: `
		: ''}${issue.message}`).join('\n')}\n\nThe plan as it stands:\n${JSON.stringify(plan)}`
}

const minutesOf = (clock: string): number => Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3))
const located = (stop: Stop): stop is Stop & Point => stop.lat !== null && stop.lon !== null
const same = (a: string, b: string): boolean => a.trim().toLowerCase() === b.trim().toLowerCase()
/** Transit has no timetable here. The driving time is measured for comparison only: a fast train beats it. */
function measuredAs(mode: NonNullable<Stop['arriveBy']>): TravelMode {
	return mode === 'transit'
		? 'drive'
		: mode
}

/**
 * Measure every way between two stops of a day that follow each other and
 * both have a position. One request per day and way of moving. A day whose
 * measurement fails keeps its legs, unmeasured. Once called off, no further
 * request is made and the measuring fails.
 */
export async function measurePlan(plan: Plan, measure: (points: Point[], mode: TravelMode) => Promise<TravelTimes>, signal?: AbortSignal): Promise<Leg[]> {
	const legs: Leg[] = []
	for (const day of plan.days) {
		const stops = day.stops.filter(located)
		const index = new Map(stops.map((stop, i) => [stop, i]))
		const pairs = day.stops.flatMap((to, i) => {
			const from = day.stops[i - 1]
			return from && to.arriveBy && located(from) && located(to)
				? [
						{ from, to, mode: to.arriveBy, stop: i },
					]
				: []
		})
		const matrices = new Map<TravelMode, TravelTimes | undefined>()
		for (const mode of new Set(pairs.map(pair => measuredAs(pair.mode)))) {
			signal?.throwIfAborted()
			matrices.set(mode, await measure(stops.map(({ lat, lon }) => ({ lat, lon })), mode).catch(() => undefined))
			// The request under way is not cut short, but nothing is made of it.
			signal?.throwIfAborted()
		}
		for (const { from, to, mode, stop } of pairs) {
			const matrix = matrices.get(measuredAs(mode))
			legs.push({
				date: day.date,
				stop,
				from: from.name,
				to: to.name,
				mode,
				minutes: matrix?.minutes[index.get(from)!]?.[index.get(to)!] ?? null,
				km: matrix?.km[index.get(from)!]?.[index.get(to)!] ?? null,
			})
		}
	}
	return legs
}

/**
 * Everything wrong with a plan that code can tell: dates, order, time to get
 * from one stop to the next, walking, and bookings that must stay as they are.
 * Whether the plan is any good is not judged here.
 */
export function checkPlan(plan: Plan, limits: PlanLimits, legs: Leg[]): Issue[] {
	const issues: Issue[] = []
	const error = (message: string, on?: string): void => void issues.push({
		severity: 'error',
		...(on && { date: on }),
		message,
	})
	const warning = (message: string, on?: string): void => void issues.push({
		severity: 'warning',
		...(on && { date: on }),
		message,
	})

	const seenDates = new Set<string>()
	for (const day of plan.days) {
		if (day.date < limits.startDate || day.date > limits.endDate)
			error(`${day.date} is outside the trip (${limits.startDate} to ${limits.endDate}).`, day.date)
		if (seenDates.has(day.date))
			error(`${day.date} is planned twice.`, day.date)
		else if ([...seenDates].some(earlier => earlier > day.date))
			error(`${day.date} comes after a later day. Days go in order.`, day.date)
		seenDates.add(day.date)
		if (day.stops.length > MAX_STOPS)
			error(`${day.stops.length} stops in one day. At most ${MAX_STOPS}.`, day.date)

		let walkedKm = 0
		day.stops.forEach((stop, i) => {
			if (minutesOf(stop.end) <= minutesOf(stop.start))
				error(`"${stop.name}" ends at ${stop.end}, not after it starts at ${stop.start}.`, day.date)
			const before = day.stops[i - 1]
			if (!before)
				return
			const gap = minutesOf(stop.start) - minutesOf(before.end)
			if (gap < 0) {
				error(`"${stop.name}" starts at ${stop.start}, before "${before.name}" ends at ${before.end}.`, day.date)
				return
			}
			if (!stop.arriveBy) {
				error(`"${stop.name}" does not say how the travelers get there from "${before.name}".`, day.date)
				return
			}
			const leg = legs.find(l => l.date === day.date && l.stop === i)
			if (!leg || leg.minutes === null) {
				warning(`The way from "${before.name}" to "${stop.name}" could not be measured, so its ${gap} minutes are unchecked.`, day.date)
				return
			}
			if (stop.arriveBy === 'walk' && leg.km !== null)
				walkedKm += leg.km
			if (stop.arriveBy === 'transit')
				warning(`"${before.name}" to "${stop.name}" by public transport is not checked against a timetable: ${gap} minutes planned for ${leg.km} km, which takes ${leg.minutes} by car.`, day.date)
			else if (leg.minutes > gap)
				error(`"${before.name}" to "${stop.name}" takes ${leg.minutes} minutes by ${stop.arriveBy} (${leg.km} km), but the plan leaves ${gap}.`, day.date)
		})
		if (limits.maxWalkKmPerDay !== undefined && walkedKm > limits.maxWalkKmPerDay)
			error(`${Math.round(walkedKm * 10) / 10} km of walking between stops, over the limit of ${limits.maxWalkKmPerDay} km.`, day.date)
	}

	// Each booking is one stop and each booked stop one booking, with the same name, day and times.
	const kept = new Set<Stop>()
	for (const booked of limits.fixed) {
		const named = plan.days.filter(day => day.date === booked.date).flatMap(day => day.stops).filter(s => same(s.name, booked.name) && !kept.has(s))
		const stop = named.find(s => s.start === booked.start && s.end === booked.end)
		if (stop) {
			kept.add(stop)
			if (!stop.fixed)
				error(`The booking "${booked.name}" on ${booked.date} is in the plan but not marked as booked.`, booked.date)
		}
		else if (named[0]) {
			kept.add(named[0])
			error(`The booking "${booked.name}" is ${booked.start} to ${booked.end}, but the plan has it ${named[0].start} to ${named[0].end}.`, booked.date)
		}
		else {
			error(`The booking "${booked.name}" on ${booked.date}, ${booked.start} to ${booked.end}, is missing from the plan.`, booked.date)
		}
	}
	for (const day of plan.days) {
		for (const stop of day.stops) {
			if (stop.fixed && !kept.has(stop))
				error(`"${stop.name}" is marked as booked, but no such booking was given.`, day.date)
		}
	}

	const visited = new Map<string, string>()
	for (const day of plan.days) {
		for (const stop of day.stops) {
			if (stop.kind !== 'sight' && stop.kind !== 'activity')
				continue
			const key = stop.name.trim().toLowerCase()
			const earlier = visited.get(key)
			if (earlier && earlier !== day.date)
				warning(`"${stop.name}" is planned on ${earlier} and again on ${day.date}.`, day.date)
			visited.set(key, day.date)
			if (!located(stop))
				warning(`"${stop.name}" has no position, so getting there is unchecked.`, day.date)
		}
	}
	for (let day = Date.parse(`${limits.startDate}T00:00:00Z`), n = 0; day <= Date.parse(`${limits.endDate}T00:00:00Z`) && n < 60; day += 86_400_000, n++) {
		const missing = new Date(day).toISOString().slice(0, 10)
		if (!seenDates.has(missing))
			warning(`${missing} has no plan.`, missing)
	}
	return issues
}

/** A plan as text for a chat message or a page: one block per day, times first. */
export function planText(plan: Plan): string {
	const days = plan.days.map((day) => {
		const stops = day.stops.map((stop) => {
			const how = stop.arriveBy
				? ` (${stop.arriveBy})`
				: ''
			const tags = `${stop.fixed ? ' [booked]' : ''}${stop.note
				? ` — ${stop.note}`
				: ''}`
			return `- ${stop.start}–${stop.end} ${stop.name}${how}${tags}`
		})
		return [`${day.date}: ${day.theme}`, ...stops].join('\n')
	})
	return days.join('\n\n')
}
