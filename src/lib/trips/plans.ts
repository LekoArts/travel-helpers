import type { Client } from '@libsql/client'
import type { Issue, Plan, Provisional } from './plan'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { database } from '../db'
import { issueSchema, planSchema, provisionalSchema } from './plan'

/** How long a checked plan can still be saved: a week after it was made. */
export const PLAN_KEPT_MS = 7 * 24 * 60 * 60 * 1000

/** A plan as code checked it, and what the check found. */
export interface CheckedPlan {
	plan: Plan
	issues: Issue[]
	provisional: Provisional[]
}

export interface KeptPlan extends CheckedPlan {
	tripId: string
	/** When it was checked, in milliseconds. */
	madeAt: number
}

const foundSchema = z.object({
	issues: z.array(issueSchema),
	provisional: z.array(provisionalSchema),
})

/**
 * Checked plans, kept so that the plan the travelers agreed to can be saved as
 * it was checked, not as a model retyped it. A plan is written once and never changed.
 */
export interface PlanStore {
	keep: (tripId: string, checked: CheckedPlan) => Promise<string>
	/** The plan with this id, whatever trip it was made for. Undefined when unknown or older than a week. */
	find: (planId: string) => Promise<KeptPlan | undefined>
}

export function createDatabasePlanStore(client: Client, now: () => number = Date.now): PlanStore {
	let ready: Promise<unknown> | undefined
	const prepare = () => ready ??= client.batch([
		'CREATE TABLE IF NOT EXISTS checked_plans (id TEXT PRIMARY KEY, trip_id TEXT NOT NULL, plan TEXT NOT NULL, issues TEXT NOT NULL, made_at INTEGER NOT NULL)',
		'CREATE INDEX IF NOT EXISTS checked_plans_made ON checked_plans (made_at)',
	], 'write').catch((error) => {
		ready = undefined
		throw error
	})
	return {
		async keep(tripId, { plan, issues, provisional }) {
			await prepare()
			const id = randomUUID()
			await client.batch([
				{
					sql: 'DELETE FROM checked_plans WHERE made_at < ?',
					args: [now() - PLAN_KEPT_MS],
				},
				{
					sql: 'INSERT INTO checked_plans (id, trip_id, plan, issues, made_at) VALUES (?, ?, ?, ?, ?)',
					args: [
						id,
						tripId,
						JSON.stringify(plan),
						JSON.stringify({ issues, provisional }),
						now(),
					],
				},
			], 'write')
			return id
		},
		async find(planId) {
			await prepare()
			const { rows } = await client.execute({
				sql: 'SELECT trip_id, plan, issues, made_at FROM checked_plans WHERE id = ? AND made_at >= ?',
				args: [planId, now() - PLAN_KEPT_MS],
			})
			const row = rows[0]
			if (!row)
				return undefined
			return {
				tripId: String(row.trip_id),
				madeAt: Number(row.made_at),
				plan: planSchema.parse(JSON.parse(String(row.plan))),
				...foundSchema.parse(JSON.parse(String(row.issues))),
			}
		},
	}
}

type PlanStop = Plan['days'][number]['stops'][number]

/** The check found this stop closed for its visit. */
function foundClosed(issues: Issue[], date: string, stop: PlanStop): boolean {
	return issues.some(issue => issue.kind === 'closed' && issue.date === date && (issue.name === undefined
		// A plan kept before a closed finding named its stop: its message starts with the stop's name in quotes and its times.
		? issue.message.startsWith(`"${stop.name}" is closed for some or all of ${stop.start} to ${stop.end} `)
		: issue.name === stop.name && issue.start === stop.start))
}

function hoursState(stop: PlanStop, date: string, provisional: Provisional[], issues: Issue[]): string {
	if (stop.fixed)
		return 'booked'
	// A stop the check found closed is never written as open, whoever's hours they were.
	if (foundClosed(issues, date, stop)) {
		return stop.hoursSource === 'google'
			? 'closed at this time by Google Maps'
			: 'closed at this time'
	}
	const unsettled = provisional.some(open => open.date === date && open.name === stop.name && open.start === stop.start)
	// Google's hours judged the stop and were not kept, so the line can name Google and nothing more.
	if (stop.hoursSource === 'google') {
		return unsettled
			? 'hours not confirmed, Google Maps did not settle them'
			: 'open by Google Maps, not by its own page'
	}
	const hours = stop.openingHours?.trim()
	const said = hours && stop.hoursSource !== 'none'
		? `${hours} (${stop.hoursSource === 'official'
			? 'its own page'
			: 'map'})`
		: undefined
	// Hours the check could not read are not hours it found the stop open in.
	if (unsettled) {
		return said
			? `hours not confirmed, given as ${said}`
			: 'hours not confirmed'
	}
	return said
		? `open ${said}`
		: ''
}

/**
 * Stops the check passed on Google Maps' hours and nothing else. Those hours
 * are not kept and are not the venue's own word, so the travelers hear which
 * stops rest on them.
 */
export function googleAlone(plan: Plan, provisional: Provisional[], issues: Issue[]): string[] {
	return plan.days.flatMap(day => day.stops
		.filter(stop => stop.hoursSource === 'google' && !stop.fixed && !foundClosed(issues, day.date, stop)
			&& !provisional.some(open => open.date === day.date && open.name === stop.name && open.start === stop.start))
		.map(stop => `${stop.name} (${day.date}, ${stop.start} to ${stop.end})`))
}

function section(heading: string, lines: string[]): string[] {
	return lines.length
		? [
				`## ${heading}`,
				...lines.map(line => `- ${line}`),
			]
		: []
}

/**
 * A checked plan as a page for the trip: a section per day, a line per stop,
 * then what the check found and what stays open. Every word comes from the
 * stored plan and its check.
 */
export function planPage({ plan, issues, provisional, madeAt }: KeptPlan): string {
	const days = plan.days.flatMap(day => [
		`## ${day.date}: ${day.theme}`,
		...day.stops.map((stop) => {
			const parts = [
				`${stop.start}–${stop.end} ${stop.name}`,
				stop.arriveBy
					? `by ${stop.arriveBy}`
					: '',
				hoursState(stop, day.date, provisional, issues),
				stop.note.trim(),
			].filter(Boolean)
			return `- ${parts.join(' · ')}`
		}),
	])
	const said = (severity: Issue['severity']) => issues.filter(issue => issue.severity === severity).map(issue => issue.message)
	return [
		...days,
		...section('Cannot work as written', said('error')),
		...section('To know', said('warning')),
		...section('Hours not confirmed', provisional.map(stop => `${stop.name} (${stop.date}, ${stop.start} to ${stop.end})`)),
		...section('Open by Google Maps alone', googleAlone(plan, provisional, issues)),
		...section('Assumed', plan.assumptions),
		...section('Unknown', plan.unknowns),
		'',
		`Checked on ${new Date(madeAt).toISOString().slice(0, 10)}.`,
	].join('\n')
}

/**
 * A plan made for some of a trip's days, put together with the days of an
 * earlier checked plan outside them. The asked dates decide which days are
 * new: a day the planner wrote outside them is left out, and an asked day it
 * did not write stays empty, never the earlier one. What the check found on a
 * kept day stays with it, and what the earlier plan assumed or did not know
 * comes along, marked as the earlier plan's; nothing on a kept day is checked
 * again.
 */
export function withKeptDays(fresh: CheckedPlan, earlier: KeptPlan, asked: { startDate: string, endDate: string }): CheckedPlan {
	const inside = (date: string) => date >= asked.startDate && date <= asked.endDate
	const keptDays = earlier.plan.days.filter(day => !inside(day.date))
	const strays = fresh.plan.days.filter(day => !inside(day.date)).map(day => day.date)
	if (keptDays.length === 0 && strays.length === 0)
		return fresh
	const kept = new Set(keptDays.map(day => day.date))
	const checkedOn = new Date(earlier.madeAt).toISOString().slice(0, 10)
	// A line already marked as an earlier plan's goes on as it is; what an earlier merge said about its own days does not go on.
	const fromEarlier = (line: string) => line.startsWith('From the plan checked on ')
		? line
		: `From the plan checked on ${checkedOn}: ${line}`
	const bookkeeping = /^(?:\S.* kept from the plan checked on |The planner also wrote )/
	const earlierLines = (lines: string[]) => kept.size > 0
		? lines.filter(line => !bookkeeping.test(line)).map(fromEarlier)
		: []
	return {
		plan: {
			days: [
				...keptDays,
				...fresh.plan.days.filter(day => inside(day.date)),
			].sort((a, b) => a.date.localeCompare(b.date)),
			assumptions: [
				...fresh.plan.assumptions,
				...(kept.size > 0
					? [`${[...kept].sort().join(', ')} kept from the plan checked on ${checkedOn}.`]
					: []),
				...(strays.length > 0
					? [`The planner also wrote ${strays.join(', ')}, which was not asked for; left out.`]
					: []),
				...earlierLines(earlier.plan.assumptions),
			],
			unknowns: [
				...fresh.plan.unknowns,
				...earlierLines(earlier.plan.unknowns),
			],
		},
		issues: [
			...earlier.issues.filter(issue => issue.date && kept.has(issue.date)),
			...fresh.issues.filter(issue => !issue.date || inside(issue.date)),
		],
		provisional: [
			...earlier.provisional.filter(stop => kept.has(stop.date)),
			...fresh.provisional.filter(stop => inside(stop.date)),
		],
	}
}

/** The checked plans of the fleet. `plan_trip` keeps them, `save_plan` reads them. */
export const plans = createDatabasePlanStore(database)
