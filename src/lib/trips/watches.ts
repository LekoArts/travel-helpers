import { toLocal, toUtc } from '../travel/zones'

/** The workflow a watch runs. One run checks one trip with one scout. */
export const WATCH_WORKFLOW = 'scout-trip'

const CRON = {
	daily: '0 7 * * *',
	weekly: '0 7 * * 1',
} as const
const TIMEZONE = 'Europe/Berlin'

export type Every = keyof typeof CRON

/** What code watches by rule, with no agent and no web search. Listed beside the scouts. */
export const RULE_KINDS = ['weather', 'hazards'] as const
export type RuleKind = typeof RULE_KINDS[number]
export const isRuleKind = (kind: string): kind is RuleKind => (RULE_KINDS as readonly string[]).includes(kind)

/** Where and from when a rule watch looks. A scout reads this off the trip itself. */
export interface WatchedPlace {
	lat: number
	lon: number
	/** The trip's first day, `YYYY-MM-DD`. */
	from: string
}

/** What a watch's schedule hands the workflow. Place and dates are there for a rule kind only. */
export interface WatchInput {
	tripId: string
	agent: string
	lat?: number
	lon?: number
	from?: string
	until?: string
}

/** One scout checking one trip on a schedule, because someone on the trip asked for it. */
export interface Watch {
	scout: string
	every: Every
	/** The trip's last day, `YYYY-MM-DD`. The watch ends with it. */
	until: string
	paused: boolean
}

interface ScheduleRow {
	id: string
	cron?: string
	endAt?: number
	status: string
	inputData?: unknown
}

/** The part of `mastra.schedules` a watch needs. */
export interface WatchSchedules {
	list: (filter: { workflowId: string, resourceId: string, status?: 'completed' }) => Promise<ScheduleRow[]>
	create: (input: { id: string, workflowId: string, cron: string, timezone: string, endAt: number, inputData: WatchInput, resourceId: string }) => Promise<unknown>
	update: (id: string, patch: { cron: string, endAt: number, status: 'active', inputData: WatchInput }) => Promise<unknown>
	delete: (id: string) => Promise<void>
}

export type Started
	= | { started: true, watch: Watch }
		| { started: false, reason: string }

const scoutOf = (row: ScheduleRow) => (row.inputData as { agent?: unknown } | undefined)?.agent

const DAY_MS = 24 * 60 * 60 * 1000

/** The last day a rule watch was given: its schedule runs a day longer. */
function lastDayOf(row: ScheduleRow): string | undefined {
	const until = (row.inputData as { until?: unknown } | undefined)?.until
	return typeof until === 'string' && isDay(until)
		? until
		: undefined
}

/** A plain list leaves out schedules that ran out, so both are asked for. */
async function rows(schedules: WatchSchedules, tripId: string, scout?: string): Promise<ScheduleRow[]> {
	const filter = { workflowId: WATCH_WORKFLOW, resourceId: `trip:${tripId}` }
	const all = [
		...await schedules.list(filter),
		...await schedules.list({ ...filter, status: 'completed' }),
	]
	return scout === undefined
		? all
		: all.filter(row => scoutOf(row) === scout)
}

/** The end of the trip's last day, or nothing when the day is not a date still ahead. */
function endOf(until: string, now: number): number | undefined {
	const end = Date.parse(`${until}T23:59:59Z`)
	return !isDay(until) || end <= now
		? undefined
		: end
}

/** The schedule's next run after `now`, at 07:00 Berlin time; weekly ones on a Monday. */
function nextRun(every: Every, now: number): number {
	for (let days = 0; days <= 8; days++) {
		const day = toLocal(new Date(now + days * DAY_MS), TIMEZONE).slice(0, 10)
		const at = toUtc(`${day}T07:00`, TIMEZONE)!.getTime()
		const monday = new Date(`${day}T00:00:00Z`).getUTCDay() === 1
		if (at > now && (every === 'daily' || monday))
			return at
	}
	throw new Error('No run within eight days')
}

/** A day of the calendar, written as YYYY-MM-DD. */
function isDay(text: string): boolean {
	if (!/^\d{4}-\d{2}-\d{2}$/.test(text))
		return false
	const at = Date.parse(`${text}T00:00:00Z`)
	// `Date.parse` turns 29 February of a common year into 1 March.
	return !Number.isNaN(at) && new Date(at).toISOString().slice(0, 10) === text
}

/** The watches a trip has now. A watch that ran out is not one. */
export async function listWatches(schedules: WatchSchedules, tripId: string): Promise<Watch[]> {
	const watches: Watch[] = []
	for (const row of await rows(schedules, tripId)) {
		const scout = scoutOf(row)
		const every = (Object.keys(CRON) as Every[]).find(key => CRON[key] === row.cron)
		if (typeof scout !== 'string' || !every || row.endAt === undefined || row.status === 'completed')
			continue
		watches.push({
			scout,
			every,
			until: lastDayOf(row) ?? new Date(row.endAt).toISOString().slice(0, 10),
			paused: row.status === 'paused',
		})
	}
	return watches
}

/**
 * Start a scout's or a rule's watch on a trip, or change the one it has. A trip
 * has at most one watch per scout or kind. A rule kind needs `place`.
 */
export async function startWatch(schedules: WatchSchedules, tripId: string, scout: string, every: Every, until: string, now = Date.now(), place?: WatchedPlace): Promise<Started> {
	const lastDay = endOf(until, now)
	// West of UTC the last day is still on when it has ended in UTC. A rule's run knows the day at the place and stops by itself.
	const endAt = lastDay !== undefined && isRuleKind(scout)
		? lastDay + DAY_MS
		: lastDay
	if (endAt === undefined)
		return { started: false, reason: 'The trip\'s last day must be a date in the future, written as YYYY-MM-DD.' }
	// The scheduler ends a schedule at once when its first run would come after its end, and says nothing.
	if (nextRun(every, now) > endAt) {
		return { started: false, reason: `This watch would never run: its next run comes after the trip's last day, ${until}.${every === 'weekly'
			? ' A daily one would.'
			: ''}` }
	}
	if (isRuleKind(scout)) {
		if (!place)
			return { started: false, reason: 'This watch needs the destination and the trip\'s first day.' }
		if (!isDay(place.from) || place.from > until)
			return { started: false, reason: 'The trip\'s first day must be a date written as YYYY-MM-DD, not after its last day.' }
	}
	const inputData: WatchInput = {
		tripId,
		agent: scout,
		...isRuleKind(scout) && place && {
			lat: place.lat,
			lon: place.lon,
			from: place.from,
			until,
		},
	}
	const [existing, ...extra] = await rows(schedules, tripId, scout)
	for (const row of extra)
		await schedules.delete(row.id)
	// A schedule that ran out cannot be extended.
	if (existing?.status === 'completed')
		await schedules.delete(existing.id)
	if (existing && existing.status !== 'completed') {
		await schedules.update(existing.id, {
			cron: CRON[every],
			endAt,
			status: 'active',
			inputData,
		})
	}
	else {
		await schedules.create({
			id: `watch-${scout}-${tripId}`,
			workflowId: WATCH_WORKFLOW,
			cron: CRON[every],
			timezone: TIMEZONE,
			endAt,
			inputData,
			resourceId: `trip:${tripId}`,
		})
	}
	return {
		started: true,
		watch: { scout, every, until, paused: false },
	}
}

/** Stop a scout's watch on a trip. False when it had none. */
export async function stopWatch(schedules: WatchSchedules, tripId: string, scout: string): Promise<boolean> {
	const found = await rows(schedules, tripId, scout)
	for (const row of found)
		await schedules.delete(row.id)
	return found.some(row => row.status !== 'completed')
}
