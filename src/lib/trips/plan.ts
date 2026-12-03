import type { Point } from '../travel/places'
import type { TravelMode, TravelTimes } from '../travel/routes'
import { z } from 'zod'

const time = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/, 'Use 24-hour HH:MM')
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD')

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
export interface PlanLimits {
	startDate: string
	endDate: string
	fixed: Fixed[]
	/** The most walking in one day, in kilometres. */
	maxWalkKmPerDay?: number
}

/** The measured way between two stops that follow each other. */
export interface Leg {
	date: string
	/** Where the stop arrived at stands in its day, counted from 0. */
	stop: number
	from: string
	to: string
	mode: Stop['arriveBy']
	/** Measured minutes, or null when it could not be measured. For transit this is the driving time: a lower bound, not a timetable. */
	minutes: number | null
	km: number | null
}

export interface Issue {
	/** An `error` makes the plan impossible as written. A `warning` is for the travelers to know. */
	severity: 'error' | 'warning'
	date?: string
	message: string
}

const minutesOf = (clock: string): number => Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3))
const located = (stop: Stop): stop is Stop & Point => stop.lat !== null && stop.lon !== null
const same = (a: string, b: string): boolean => a.trim().toLowerCase() === b.trim().toLowerCase()
/** Transit has no timetable here. Nothing on rails or roads is much faster than a car door to door, so that is its lower bound. */
function measuredAs(mode: NonNullable<Stop['arriveBy']>): TravelMode {
	return mode === 'transit'
		? 'drive'
		: mode
}

/**
 * Measure every way between two stops of a day that follow each other and
 * both have a position. One request per day and way of moving. A day whose
 * measurement fails keeps its legs, unmeasured.
 */
export async function measurePlan(plan: Plan, measure: (points: Point[], mode: TravelMode) => Promise<TravelTimes>): Promise<Leg[]> {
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
		for (const mode of new Set(pairs.map(pair => measuredAs(pair.mode))))
			matrices.set(mode, await measure(stops.map(({ lat, lon }) => ({ lat, lon })), mode).catch(() => undefined))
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
		seenDates.add(day.date)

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
			if (leg.minutes > gap) {
				error(stop.arriveBy === 'transit'
					? `"${before.name}" to "${stop.name}" has ${gap} minutes, but even by car it takes ${leg.minutes} (${leg.km} km), and public transport is rarely faster.`
					: `"${before.name}" to "${stop.name}" takes ${leg.minutes} minutes by ${stop.arriveBy} (${leg.km} km), but the plan leaves ${gap}.`, day.date)
			}
			else if (stop.arriveBy === 'transit') {
				warning(`"${before.name}" to "${stop.name}" by public transport is not checked against a timetable (${leg.km} km, ${gap} minutes planned).`, day.date)
			}
		})
		if (limits.maxWalkKmPerDay !== undefined && walkedKm > limits.maxWalkKmPerDay)
			error(`${Math.round(walkedKm * 10) / 10} km of walking between stops, over the limit of ${limits.maxWalkKmPerDay} km.`, day.date)
	}

	for (const booked of limits.fixed) {
		const stop = plan.days.find(day => day.date === booked.date)?.stops.find(s => same(s.name, booked.name))
		if (!stop)
			error(`The booking "${booked.name}" on ${booked.date}, ${booked.start} to ${booked.end}, is missing from the plan.`, booked.date)
		else if (stop.start !== booked.start || stop.end !== booked.end)
			error(`The booking "${booked.name}" is ${booked.start} to ${booked.end}, but the plan has it ${stop.start} to ${stop.end}.`, booked.date)
	}
	for (const day of plan.days) {
		for (const stop of day.stops) {
			if (stop.fixed && !limits.fixed.some(booked => booked.date === day.date && same(booked.name, stop.name)))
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
