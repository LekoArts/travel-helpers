/** The workflow a watch runs. One run checks one trip with one scout. */
export const WATCH_WORKFLOW = 'scout-trip'

const CRON = {
	daily: '0 7 * * *',
	weekly: '0 7 * * 1',
} as const
const TIMEZONE = 'Europe/Berlin'

export type Every = keyof typeof CRON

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
	create: (input: { id: string, workflowId: string, cron: string, timezone: string, endAt: number, inputData: { tripId: string, agent: string }, resourceId: string }) => Promise<unknown>
	update: (id: string, patch: { cron: string, endAt: number, status: 'active' }) => Promise<unknown>
	delete: (id: string) => Promise<void>
}

export type Started
	= | { started: true, watch: Watch }
		| { started: false, reason: string }

const scoutOf = (row: ScheduleRow) => (row.inputData as { agent?: unknown } | undefined)?.agent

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
	if (!/^\d{4}-\d{2}-\d{2}$/.test(until))
		return undefined
	const end = Date.parse(`${until}T23:59:59Z`)
	// `Date.parse` turns 29 February of a common year into 1 March.
	return Number.isNaN(end) || end <= now || new Date(end).toISOString().slice(0, 10) !== until
		? undefined
		: end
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
			until: new Date(row.endAt).toISOString().slice(0, 10),
			paused: row.status === 'paused',
		})
	}
	return watches
}

/** Start a scout's watch on a trip, or change the one it has. A trip has at most one watch per scout. */
export async function startWatch(schedules: WatchSchedules, tripId: string, scout: string, every: Every, until: string, now = Date.now()): Promise<Started> {
	const endAt = endOf(until, now)
	if (endAt === undefined)
		return { started: false, reason: 'The trip\'s last day must be a date in the future, written as YYYY-MM-DD.' }
	const [existing, ...extra] = await rows(schedules, tripId, scout)
	for (const row of extra)
		await schedules.delete(row.id)
	// A schedule that ran out cannot be extended.
	if (existing?.status === 'completed')
		await schedules.delete(existing.id)
	if (existing && existing.status !== 'completed') {
		await schedules.update(existing.id, { cron: CRON[every], endAt, status: 'active' })
	}
	else {
		await schedules.create({
			id: `watch-${scout}-${tripId}`,
			workflowId: WATCH_WORKFLOW,
			cron: CRON[every],
			timezone: TIMEZONE,
			endAt,
			inputData: { tripId, agent: scout },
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
