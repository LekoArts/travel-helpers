import type { Point } from '../travel/places'
import type { TravelMode, TravelTimes } from '../travel/routes'
import { z } from 'zod'
import { daysBetween } from '../days'
import { openAt } from '../travel/hours'
import { toLocal, toUtc } from '../travel/zones'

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
	openingHours: z.string().nullable().describe('The place\'s opening hours exactly as find_places or the place\'s own page gave them, such as "Tu-Su 10:00-18:00". Null when you have none; never write hours from memory'),
	hoursSource: z.enum(['map', 'official', 'google', 'none']).describe('Where openingHours come from: map for find_places, official only for the place\'s own page, none when there are none. Never write google: only the check sets it, on a stop it judged by Google Maps\' hours, which are not kept'),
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
	timezone: z.string().min(1).optional().describe('Only when the day and times are on another clock than the destination\'s, such as working hours kept on the clock at home: that clock\'s IANA zone, such as Europe/Berlin. Code turns them into the destination\'s time. Leave out for times that are already the destination\'s'),
})
export type Fixed = z.infer<typeof fixedSchema>

/**
 * A booking given on another clock, as it falls on the place's: working hours
 * of 09:00 to 17:00 in Berlin are 16:00 to midnight in Taipei in winter and an
 * hour earlier once Germany's clocks went forward. One that runs over midnight
 * there becomes two, a day each. Nothing when a zone or a time cannot be read.
 */
export function onPlaceClock(booking: Fixed, zone: string): Fixed[] | undefined {
	const { timezone, ...held } = booking
	if (!timezone)
		return [held]
	const from = toUtc(`${booking.date}T${booking.start}`, timezone)
	const until = toUtc(`${booking.date}T${booking.end}`, timezone)
	if (!from || !until || until <= from || !toUtc(`${booking.date}T00:00`, zone))
		return undefined
	const [startDay, start] = toLocal(from, zone).split('T') as [string, string]
	const [endDay, end] = toLocal(until, zone).split('T') as [string, string]
	if (endDay === startDay) {
		return [
			{
				name: booking.name,
				date: startDay,
				start,
				end,
			},
		]
	}
	return [
		{
			name: booking.name,
			date: startDay,
			start,
			end: '23:59',
		},
		...(end === '00:00'
			? []
			: [
					{
						name: booking.name,
						date: endDay,
						start: '00:00',
						end,
					},
				]),
	]
}

/** What a plan has to hold to. */
export const limitsSchema = z.object({
	startDate: date,
	endDate: date,
	fixed: z.array(fixedSchema).describe('What is already booked or must be attended, a traveler\'s working hours included, on the destination\'s own clock. Empty when nothing'),
	maxWalkKmPerDay: z.number().positive().optional().describe('The most walking between stops in one day, in kilometres, when the travelers named a limit'),
	countryCode: z.string().regex(/^[A-Z]{2}$/i).optional().describe('The destination\'s two-letter country code, such as PT. Opening hours that name public holidays are read with it'),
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
	/**
	 * Minutes on the streets, or null when it could not be measured. For public
	 * transport: from leaving the stop before until getting there by the
	 * timetable, the wait included, or null without a timetable. Never a
	 * driving time.
	 */
	minutes: number | null
	km: number | null
	/** Set when the minutes come from a published timetable. */
	measured?: 'timetable'
	/** The connection the minutes are from, in words. */
	via?: string
	/** Set on a way by public transport that was not looked up, because the plan has more of them than one check asks for. */
	unasked?: true
}

/** How many ways by public transport one check looks up in the timetable. */
export const MAX_TRANSIT_LOOKUPS = 8

/** The connection for one way by public transport, leaving at a local time. Nothing when no timetable has one. */
export type Connect = (way: { from: Point, to: Point, at: string }) => Promise<{ minutes: number, via: string } | undefined>

export const issueSchema = z.object({
	/** An `error` makes the plan impossible as written. A `warning` is for the travelers to know. */
	severity: z.enum(['error', 'warning']),
	/** Set on what the opening hours, the ways between stops and the walking limit found, so a caller can tell them from the rest. */
	kind: z.enum(['closed', 'travel-time', 'walk-limit']).optional(),
	date: z.string().optional(),
	/** On `closed`: the stop it is about, by its name and start, so nothing later calls that stop open. */
	name: z.string().optional(),
	start: z.string().optional(),
	message: z.string(),
})
export type Issue = z.infer<typeof issueSchema>

/** A stop whose opening hours nobody could confirm. Not wrong, but for the travelers to check. */
export const provisionalSchema = z.object({
	date: z.string(),
	name: z.string(),
	start: z.string(),
	end: z.string(),
})
export type Provisional = z.infer<typeof provisionalSchema>

/** What code found: what is wrong with a plan, and which stops stand on hours nobody confirmed. */
export interface Checked {
	issues: Issue[]
	provisional: Provisional[]
}

const located = (stop: Stop): stop is Stop & Point => stop.lat !== null && stop.lon !== null

/** How many lookups of one kind (hours, ways there) a plan has under way at once; the two kinds run side by side. Providers that want one request at a time pace themselves. */
const AT_ONCE = 4

/** Runs `work` for every item, `AT_ONCE` at a time. Once called off, nothing further starts and the whole fails. */
export async function eachAtOnce<T>(items: readonly T[], work: (item: T) => Promise<void>, signal?: AbortSignal): Promise<void> {
	let next = 0
	const worker = async () => {
		while (next < items.length) {
			signal?.throwIfAborted()
			await work(items[next++]!)
		}
	}
	await Promise.all(Array.from({
		length: Math.min(AT_ONCE, items.length),
	}, worker))
	signal?.throwIfAborted()
}

/** The most stops of one plan whose hours are looked up on the map. */
export const MAX_HOURS_LOOKUPS = 10

/** Stops that are somewhere with doors. A walk, a rest, the hotel and work are not judged by hours. */
const hasHours = (stop: Stop): boolean => stop.kind === 'sight' || stop.kind === 'activity' || stop.kind === 'meal'

/** Stops a plan may not move: what was booked, and working hours, which are not the planner's to place. */
const held = (stop: Stop): boolean => stop.fixed || stop.kind === 'work'

/** What the map says about the hours of a stop that carries its own page's. */
export type MapHours = Map<Stop, string>

/** Hours a stop may be judged by but that may not be kept, as Google's: they never go on the stop. */
export interface UnkeptHours { text: string, by: string }
export type JudgedBy = Map<Stop, UnkeptHours>

/**
 * Looks up a stop's hours: `missing` for a stop that has none, `compare` to set the map beside a
 * stop's own page. Text is the map's and goes on the stop; `UnkeptHours` only judges it.
 */
export type FindHours = (stop: Point & { name: string }, why: 'missing' | 'compare') => Promise<string | UnkeptHours | undefined>

/** Up to `most` stops that `wanted` marks, as [day, stop], taking from each day in turn so a long plan's last days are not left without any. */
function dayByDay(wanted: boolean[][], most: number): (readonly [number, number])[] {
	const wanting = wanted.map((day, d) => day.flatMap((want, s) => want
		? [
				[d, s] as const,
			]
		: []))
	const turns: (readonly [number, number])[] = []
	for (let round = 0; turns.length < most && wanting.some(day => day.length > round); round++) {
		for (const day of wanting) {
			if (day[round] && turns.length < most)
				turns.push(day[round]!)
		}
	}
	return turns
}

/**
 * The plan with the map's hours on stops that came without any. At most
 * `MAX_HOURS_LOOKUPS` stops are asked for. A lookup that fails or finds
 * nothing leaves the stop as it was.
 *
 * With `beside`, what is left of those lookups goes to stops that carry hours
 * from their own page: the map's are put there, next to the stop and not on
 * it, so the check can show both where they disagree.
 */
export async function addHours(plan: Plan, findHours: FindHours, signal?: AbortSignal, beside?: MapHours, judgedBy?: JudgedBy): Promise<Plan> {
	// Only this lookup may say google. A plan that comes saying so, as one sent back for repair does, starts over.
	const days = plan.days.map(day => ({
		...day,
		stops: day.stops.map(stop => stop.hoursSource === 'google'
			? { ...stop, openingHours: null, hoursSource: 'none' as const }
			: stop),
	}))
	const turns = dayByDay(days.map(day => day.stops.map(stop => !stop.fixed && hasHours(stop) && !stop.openingHours?.trim() && located(stop))), MAX_HOURS_LOOKUPS)
	await eachAtOnce(turns, async ([d, s]) => {
		const stop = days[d]!.stops[s]!
		const found = await findHours({ name: stop.name, lat: stop.lat!, lon: stop.lon! }, 'missing').catch(() => undefined)
		if (found && typeof found !== 'string' && judgedBy) {
			// The hours stay off the stop; that they were Google's goes on it, so the plan can say whose word it has.
			const judged = { ...stop, hoursSource: 'google' as const }
			judgedBy.set(judged, found)
			days[d]!.stops[s] = judged
		}
		else if (typeof found === 'string' && found) {
			days[d]!.stops[s] = { ...stop, openingHours: found, hoursSource: 'map' as const }
		}
	}, signal)
	const compared = beside
		? dayByDay(days.map(day => day.stops.map(stop => !stop.fixed && hasHours(stop) && stop.hoursSource === 'official' && Boolean(stop.openingHours?.trim()) && located(stop))), MAX_HOURS_LOOKUPS - turns.length)
				.map(([d, s]) => days[d]!.stops[s]!)
		: []
	await eachAtOnce(compared, async (stop) => {
		const found = await findHours({ name: stop.name, lat: stop.lat!, lon: stop.lon! }, 'compare').catch(() => undefined)
		if (typeof found === 'string' && found)
			beside!.set(stop, found)
	}, signal)
	signal?.throwIfAborted()
	return { ...plan, days }
}

/**
 * A plan with everything code found wrong with it, on measured ways. With
 * `findHours`, stops without opening hours get the map's first; the plan
 * that comes back is the one that was checked. A stop with hours from its own
 * page is judged by those, and the map is asked only to show where it differs.
 */
export async function measureAndCheck(plan: Plan, limits: PlanLimits, measure: Parameters<typeof measurePlan>[1], signal?: AbortSignal, findHours?: Parameters<typeof addHours>[1], connect?: Connect): Promise<Checked & { plan: Plan }> {
	const mapSays: MapHours = new Map()
	const judgedBy: JudgedBy = new Map()
	// Hours change no stop's place or way there, so both are looked up at once.
	const [timed, legs] = await Promise.all([
		findHours
			? addHours(plan, findHours, signal, mapSays, judgedBy)
			: plan,
		measurePlan(plan, measure, signal, connect),
	])
	const found = checkPlan(timed, limits, legs, mapSays, judgedBy)
	if (!found.issues.some(issue => issue.kind === 'travel-time'))
		return { plan: timed, ...found }
	// Too little time to get somewhere is often only a clock to move: code does that, and the planner is asked only when it cannot.
	const { plan: roomy, moved } = makeRoom(timed, legs, [mapSays, judgedBy])
	const errors = (checked: Checked) => checked.issues.filter(issue => issue.severity === 'error').length
	const again = moved.length > 0
		? checkPlan(roomy, limits, legs, mapSays, judgedBy)
		: undefined
	return again && errors(again) < errors(found)
		? { plan: roomy, ...again }
		: { plan: timed, ...found }
}

/**
 * The most code moves one stop, and all of a day's stops together. More than
 * that is a route that goes back and forth, which the planner has to change,
 * not the clock.
 */
const MOST_MOVED = { stop: 30, day: 45 }

const minutesOf = (clock: string): number => Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3))
const clock = (minutes: number): string => `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`

/**
 * The plan with stops moved later where the measured way to them takes longer
 * than the plan leaves, each by just enough. A day is changed only when every
 * such way then fits without moving a booking, running past midnight or
 * moving more than `MOST_MOVED`, and without leaving later on a way whose
 * time came from a timetable; otherwise it stays as it was, for the planner
 * to mend. What `notes` held
 * about a stop is carried to the moved one. `moved` names the changed days.
 */
export function makeRoom(plan: Plan, legs: Leg[], notes: Map<Stop, unknown>[] = []): { plan: Plan, moved: string[] } {
	const moved: string[] = []
	const days = plan.days.map((day) => {
		const stops = [...day.stops]
		let changed = false
		let movedBy = 0
		for (let i = 1; i < stops.length; i++) {
			const stop = stops[i]!
			const leg = legs.find(l => l.date === day.date && l.stop === i)
			const counted = leg && leg.minutes !== null && (stop.arriveBy !== 'transit' || leg.measured === 'timetable')
			if (!counted)
				continue
			// A timetable was read for leaving when the stop before ended. Once that stop moved, its time to get here is not known.
			if (leg.measured === 'timetable' && stops[i - 1] !== day.stops[i - 1])
				return day
			const earliest = minutesOf(stops[i - 1]!.end) + leg.minutes!
			const late = earliest - minutesOf(stop.start)
			if (late <= 0)
				continue
			movedBy += late
			if (held(stop) || minutesOf(stop.end) + late > 23 * 60 + 59 || late > MOST_MOVED.stop || movedBy > MOST_MOVED.day)
				return day
			stops[i] = {
				...stop,
				start: clock(minutesOf(stop.start) + late),
				end: clock(minutesOf(stop.end) + late),
			}
			changed = true
		}
		if (!changed)
			return day
		moved.push(day.date)
		day.stops.forEach((before, i) => {
			if (stops[i] !== before) {
				for (const note of notes) {
					if (note.has(before))
						note.set(stops[i]!, note.get(before))
				}
			}
		})
		return { ...day, stops }
	})
	return moved.length === 0
		? { plan, moved }
		: {
				plan: {
					...plan,
					days,
					assumptions: [...plan.assumptions, `Code moved stops later on ${moved.join(', ')} to leave the measured time to get there.`],
				},
				moved,
			}
}

/** What the planner is asked: the request and what the plan has to hold to. */
export function planRequest(request: string, limits: PlanLimits): string {
	return `${request}\n\nThe trip runs from ${limits.startDate} to ${limits.endDate}.${limits.maxWalkKmPerDay
		? ` At most ${limits.maxWalkKmPerDay} km of walking between stops in one day.`
		: ''}\nAlready booked, to keep exactly and mark as fixed: ${limits.fixed.length > 0
		? JSON.stringify(limits.fixed)
		: 'nothing'}.`
}

/** A day's stops in an order that code measured as a shorter walk. */
export interface ShorterDay {
	date: string
	order: string[]
}

/**
 * What to tell the planner so it mends a plan: what was asked, the plan as it
 * stands and each thing wrong with it. `shorter` adds, for a day with too
 * much way in it, an order of its stops that is a shorter walk; the planner
 * may take it or not, and the plan is checked again either way.
 */
export function repairRequest(asked: string, plan: Plan, issues: Issue[], shorter: ShorterDay[] = []): string {
	const errors = issues.filter(issue => issue.severity === 'error')
	const orders = shorter.length > 0
		? `\n\nA shorter walk, measured by code, would be these orders. They know nothing of opening hours or of what matters most to the travelers; take one where it helps and give each stop new times:\n${shorter.map(day => `- ${day.date}: ${day.order.map(name => `"${name}"`).join(', ')}`).join('\n')}`
		: ''
	return `${asked}\n\nYou wrote the plan below for this. It cannot work as written. Code measured the ways between the stops and checked the times and the opening hours. Give the whole plan again with these fixed, and change nothing else. A stop that is closed moves to a time or a day when its hours say it is open, or makes way for something else:\n${errors.map(issue => `- ${issue.date
		? `${issue.date}: `
		: ''}${issue.message}`).join('\n')}${orders}\n\nThe plan as it stands:\n${JSON.stringify(plan)}`
}

const weekday = (day: string): string => new Date(`${day}T12:00:00Z`).toLocaleDateString('en-GB', { weekday: 'long', timeZone: 'UTC' })
const same = (a: string, b: string): boolean => a.trim().toLowerCase() === b.trim().toLowerCase()
const words = (name: string): string[] => name.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').match(/[\p{L}\p{N}]+/gu) ?? []
/** One name holds the other as whole words, so "Cervejaria Ramiro" is the booking "Dinner at Cervejaria Ramiro". */
function sameBooking(a: string, b: string): boolean {
	const [shorter, longer] = [
		words(a),
		words(b),
	].sort((x, y) => x.length - y.length) as [string[], string[]]
	if (!shorter.length)
		return false
	for (let i = 0; i + shorter.length <= longer.length; i++) {
		if (shorter.every((word, j) => longer[i + j] === word))
			return true
	}
	return false
}
/**
 * Measure every way between two stops of a day that follow each other and
 * both have a position. One request per day and way of moving on the
 * streets, `AT_ONCE` under way at a time. A way by public transport is looked up in the timetable with
 * `connect`, leaving when the stop before ends, for the first
 * `MAX_TRANSIT_LOOKUPS` of the plan; it is never measured as a drive. A way
 * whose measurement or lookup fails stays, unmeasured. Once called off, no
 * further request is made and the measuring fails.
 */
export async function measurePlan(plan: Plan, measure: (points: Point[], mode: TravelMode) => Promise<TravelTimes>, signal?: AbortSignal, connect?: Connect): Promise<Leg[]> {
	const days = plan.days.map((day) => {
		const stops = day.stops.filter(located)
		const pairs = day.stops.flatMap((to, i) => {
			const from = day.stops[i - 1]
			return from && to.arriveBy && located(from) && located(to)
				? [
						{ from, to, mode: to.arriveBy, stop: i },
					]
				: []
		})
		return {
			day,
			stops,
			index: new Map(stops.map((stop, i) => [stop, i])),
			pairs,
			matrices: new Map<TravelMode, TravelTimes | undefined>(),
		}
	})
	const asked = days.flatMap(({ pairs }) => pairs.filter(pair => pair.mode === 'transit')).slice(0, connect
		? MAX_TRANSIT_LOOKUPS
		: 0)
	const found = new Map<(typeof asked)[number], Awaited<ReturnType<Connect>> | undefined>()
	const requests = [
		...days.flatMap(entry => [
			...new Set(entry.pairs.flatMap(pair => pair.mode === 'transit'
				? []
				: [pair.mode])),
		].map(mode => async () => {
			entry.matrices.set(mode, await measure(entry.stops.map(({ lat, lon }) => ({ lat, lon })), mode).catch(() => undefined))
		})),
		...asked.map(pair => async () => {
			const date = days.find(entry => entry.pairs.includes(pair))!.day.date
			found.set(pair, await connect!({
				from: { lat: pair.from.lat, lon: pair.from.lon },
				to: { lat: pair.to.lat, lon: pair.to.lon },
				at: `${date}T${pair.from.end}`,
			}).catch(() => undefined))
		}),
	]
	// A request under way is not cut short once called off, but nothing is made of it.
	await eachAtOnce(requests, request => request(), signal)

	const legs: Leg[] = []
	for (const { day, index, pairs, matrices } of days) {
		for (const pair of pairs) {
			const { from, to, mode, stop } = pair
			const way = {
				date: day.date,
				stop,
				from: from.name,
				to: to.name,
				mode,
			}
			if (mode !== 'transit') {
				const matrix = matrices.get(mode)
				legs.push({
					...way,
					minutes: matrix?.minutes[index.get(from)!]?.[index.get(to)!] ?? null,
					km: matrix?.km[index.get(from)!]?.[index.get(to)!] ?? null,
				})
				continue
			}
			const connection = found.get(pair)
			if (connection) {
				legs.push({
					...way,
					minutes: connection.minutes,
					km: null,
					measured: 'timetable',
					via: connection.via,
				})
			}
			else if (asked.includes(pair) || !connect) {
				legs.push({ ...way, minutes: null, km: null })
			}
			else {
				legs.push({
					...way,
					minutes: null,
					km: null,
					unasked: true as const,
				})
			}
		}
	}
	return legs
}

/**
 * Everything wrong with a plan that code can tell: dates, order, time to get
 * from one stop to the next, walking, bookings that must stay as they are,
 * and opening hours. A stop that is shut during its time is wrong. A stop
 * whose hours are missing or do not settle it is provisional, not wrong. A
 * booking is never judged by hours: the travelers hold a ticket for that time.
 * Whether the plan is any good is not judged here.
 */
export function checkPlan(plan: Plan, limits: PlanLimits, legs: Leg[], mapSays?: MapHours, judgedBy?: JudgedBy): Checked {
	const issues: Issue[] = []
	const provisional: Provisional[] = []
	const error = (message: string, on?: string, kind?: Issue['kind']): void => void issues.push({
		severity: 'error',
		...(kind && { kind }),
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
			if (stop.arriveBy === 'transit') {
				if (leg?.measured === 'timetable' && leg.minutes !== null) {
					if (leg.minutes > gap)
						error(`"${before.name}" to "${stop.name}" by public transport takes ${leg.minutes} minutes from ${before.end} by the timetable (${leg.via}), but the plan leaves ${gap}.`, day.date, 'travel-time')
				}
				else {
					warning(`"${before.name}" to "${stop.name}" by public transport is not checked against a timetable (${leg?.unasked
						? `only the first ${MAX_TRANSIT_LOOKUPS} such ways of a plan are looked up`
						: 'none was found for it'}), so its ${gap} minutes are unchecked.`, day.date)
				}
				return
			}
			if (!leg || leg.minutes === null) {
				warning(`The way from "${before.name}" to "${stop.name}" could not be measured, so its ${gap} minutes are unchecked.`, day.date)
				return
			}
			if (stop.arriveBy === 'walk' && leg.km !== null)
				walkedKm += leg.km
			if (leg.minutes > gap)
				error(`"${before.name}" to "${stop.name}" takes ${leg.minutes} minutes by ${stop.arriveBy} (${leg.km} km), but the plan leaves ${gap}.`, day.date, 'travel-time')
		})
		if (limits.maxWalkKmPerDay !== undefined && walkedKm > limits.maxWalkKmPerDay)
			error(`${Math.round(walkedKm * 10) / 10} km of walking between stops, over the limit of ${limits.maxWalkKmPerDay} km.`, day.date, 'walk-limit')
	}

	// Each booking is one stop and each booked stop one booking, on the same day and times. The planner may
	// shorten or lengthen a booking's name; the exact name is taken first.
	const kept = new Set<Stop>()
	for (const booked of limits.fixed) {
		const named = plan.days.filter(day => day.date === booked.date).flatMap(day => day.stops).filter(s => sameBooking(s.name, booked.name) && !kept.has(s)).sort((a, b) => Number(same(b.name, booked.name)) - Number(same(a.name, booked.name)))
		const stop = named.find(s => s.start === booked.start && s.end === booked.end)
		if (stop) {
			kept.add(stop)
			if (!held(stop))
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
			else if (stop.kind === 'work' && !kept.has(stop))
				warning(`"${stop.name}" is working time that was not given with its hours, so nothing holds it to ${stop.start} to ${stop.end}.`, day.date)
		}
	}

	for (const day of plan.days) {
		for (const stop of day.stops) {
			if (stop.fixed || !hasHours(stop) || minutesOf(stop.end) < minutesOf(stop.start))
				continue
			// A stop that says google carries no hours: without the lookup's answer beside it, nothing confirms it.
			const text = stop.hoursSource === 'none' || stop.hoursSource === 'google'
				? null
				: stop.openingHours
			const span = { from: `${day.date}T${stop.start}`, until: `${day.date}T${stop.end}`, countryCode: limits.countryCode }
			// A stop without hours of its own may be judged by hours that are not kept.
			const unkept = text?.trim()
				? undefined
				: judgedBy?.get(stop)
			if (unkept) {
				const said = openAt(unkept.text, span)
				if (said === 'closed') {
					issues.push({
						severity: 'error',
						kind: 'closed',
						date: day.date,
						name: stop.name,
						start: stop.start,
						// Without the hours themselves: this message is kept with the plan, and these hours may not be.
						message: `"${stop.name}" is closed for some or all of ${stop.start} to ${stop.end} on ${weekday(day.date)} ${day.date}, by ${unkept.by}. place_details gives its hours.`,
					})
				}
				else if (said === 'unknown') {
					provisional.push({
						date: day.date,
						name: stop.name,
						start: stop.start,
						end: stop.end,
					})
				}
				continue
			}
			const state = openAt(text, span)
			// Its own page outranks the map: the stop is judged by the page alone, and the map is only shown.
			const map = stop.hoursSource === 'official'
				? mapSays?.get(stop)?.trim()
				: undefined
			const mapState = map
				? openAt(map, span)
				: 'unknown'
			const differs = map && mapState !== 'unknown' && state !== 'unknown' && mapState !== state
				? ` The map disagrees (${map}) and would have it ${mapState}; its own page counts.`
				: ''
			if (differs && state === 'open')
				warning(`"${stop.name}" is open for ${stop.start} to ${stop.end} by its own page (${text!.trim()}).${differs}`, day.date)
			if (state === 'closed') {
				issues.push({
					severity: 'error',
					kind: 'closed',
					date: day.date,
					name: stop.name,
					start: stop.start,
					message: `"${stop.name}" is closed for some or all of ${stop.start} to ${stop.end} on ${weekday(day.date)} ${day.date}. Its opening hours (${stop.hoursSource === 'official'
						? 'from its own page'
						: 'from the map'}): ${text!.trim()}.${differs}`,
				})
			}
			else if (state === 'unknown') {
				provisional.push({
					date: day.date,
					name: stop.name,
					start: stop.start,
					end: stop.end,
				})
			}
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
	for (const missing of daysBetween(limits.startDate, limits.endDate)) {
		if (!seenDates.has(missing))
			warning(`${missing} has no plan.`, missing)
	}
	return { issues, provisional }
}

/** A plan as text for a chat message or a page: one block per day, times first. */
export function planText(plan: Plan): string {
	const days = plan.days.map((day) => {
		const stops = day.stops.map((stop) => {
			const how = stop.arriveBy
				? ` (${stop.arriveBy})`
				: ''
			const hours = stop.hoursSource === 'google'
				? ' [hours checked at Google Maps, not kept]'
				: stop.openingHours?.trim() && stop.hoursSource !== 'none'
					? ` [open ${stop.openingHours.trim()}, ${stop.hoursSource === 'official'
						? 'its own page'
						: 'map'}]`
					: ''
			const tags = `${stop.fixed ? ' [booked]' : ''}${hours}${stop.note
				? ` — ${stop.note}`
				: ''}`
			return `- ${stop.start}–${stop.end} ${stop.name}${how}${tags}`
		})
		return [`${day.date}: ${day.theme}`, ...stops].join('\n')
	})
	return days.join('\n\n')
}
