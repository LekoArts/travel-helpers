import type { ForecastDay } from '../travel/forecast'
import type { Hazard, HazardSource } from '../travel/hazards'
import type { DayFlag } from '../travel/suitability'
import type { Finding } from './findings'
import type { RuleKind } from './watches'
import { z } from 'zod'

/**
 * What a rule watch goes by. The weather's own limits are the table in
 * `src/lib/travel/suitability.ts`: a day is told about when its set of flags changes.
 */
export const RULES = {
	/** How far from the destination a hazard still counts, to its centre. */
	hazardWithinKm: 300,
	/** How many days back hazards are asked for. */
	hazardSinceDays: 7,
	/** An earthquake from this magnitude counts whatever its alert level. */
	hazardMagnitude: 6,
	/** GDACS levels that count, lowest first. A level counts as risen when it moves right. */
	hazardLevels: ['orange', 'red'],
	/** Where a hazard points when its source gave no usable link. */
	hazardUrl: 'https://www.gdacs.org/',
} as const

/** One day or event as a run sees it now. */
export interface Seen {
	/** Compared with what was told last. Empty when there is nothing to say about it. */
	state: string
	/** Higher is worse. Set for a hazard, where only a rise is told. */
	rank?: number
	/** The change in one sentence, built here from numbers and names of this code. `before` is the state told last. */
	sentence: (before: string | undefined) => string
	/** What the source calls it, for the concierge to judge. Never written to Knowledge. */
	sourceWords?: string
	/** Other ids the same event goes by: an earthquake has one at each source. */
	also?: string[]
	url: string
}
export type Observed = Record<string, Seen>

/** What the trip was last told about each day or event, and how many changes of it were told. */
export const toldSchema = z.record(z.string(), z.object({
	state: z.string(),
	rank: z.number().optional(),
	told: z.number().int().min(0),
	also: z.array(z.string()).optional(),
}))
export type Told = z.infer<typeof toldSchema>

/** A watch's stored state. `place` is where it was seen from: a watch that moved starts over. */
export const watchStateSchema = z.object({
	place: z.string(),
	items: toldSchema,
	/** Changes a run was about to tell. Stored before the telling, so a run that died after it is caught up on. */
	pending: z.array(z.object({
		id: z.string(),
		key: z.string(),
		state: z.string(),
		rank: z.number().optional(),
		also: z.array(z.string()).optional(),
	})).optional(),
})
export type Pending = NonNullable<z.infer<typeof watchStateSchema>['pending']>

/** A change worth telling. `sentence` is the part that may go to Knowledge. */
export interface Change extends Finding {
	id: string
	state: string
	sentence: string
}

const FLAG_NAMES: Record<DayFlag['flag'], string> = {
	'rain': 'rain',
	'storm': 'storm',
	'heat': 'heat',
	'cold': 'frost all day',
	'wind': 'strong wind',
	'poor-air': 'poor air',
	'high-uv': 'very high UV',
}

/** `rain (12 mm)`. Words and numbers of this code only. */
/** Near freezing, what falls may be snow, and the forecast's millimetres count both. */
const SNOW_POSSIBLE_HIGH_C = 3

function flagText({ flag, value, unit, because }: DayFlag, highC: number): string {
	const number = unit === '%'
		? `${value} % chance`
		: unit === '°C'
			? `high of ${value} °C`
			: `${value} ${unit}`
	const name = flag === 'rain' && highC <= SNOW_POSSIBLE_HIGH_C
		? 'rain or snow'
		: FLAG_NAMES[flag]
	return `${name} (${because ?? number})`
}

/** `Saturday 13 March 2027` for `2027-03-13`. */
export function dayName(date: string): string {
	return new Intl.DateTimeFormat('en-GB', {
		weekday: 'long',
		day: 'numeric',
		month: 'long',
		year: 'numeric',
		timeZone: 'UTC',
	}).format(new Date(`${date}T12:00:00Z`)).replace(',', '')
}

const flagNames = (state: string): string => state.split('+').map(flag => FLAG_NAMES[flag as DayFlag['flag']] ?? flag).join(', ')

/** Each forecast day reduced to its flags. A day without a flag is there too, with an empty state. */
export function weatherState(days: ForecastDay[]): Observed {
	return Object.fromEntries(days.map((day) => {
		const flags = [...day.flags].sort((a, b) => a.flag.localeCompare(b.flag))
		const state = flags.map(flag => flag.flag).join('+')
		const now = flags.map(flag => flagText(flag, day.highC)).join(', ')
		return [
			day.date,
			{
				state,
				// A forecast has no page of its own to point at.
				url: '',
				sentence: (before: string | undefined) => {
					if (state === '')
						return `The forecast for ${dayName(day.date)} no longer shows ${flagNames(before ?? '')}.`
					return before === undefined
						? `The forecast for ${dayName(day.date)} shows ${now}.`
						: `The forecast for ${dayName(day.date)} now shows ${now} (before: ${before === ''
							? 'nothing of note'
							: flagNames(before)}).`
				},
			},
		]
	}))
}

/** The events that count: an orange or red alert, or an earthquake from magnitude 6, within 300 km. */
export function hazardState(events: Hazard[]): Observed {
	const counted = events.filter(event =>
		event.distanceKm <= RULES.hazardWithinKm
		&& (event.level !== undefined || (event.magnitude ?? 0) >= RULES.hazardMagnitude))
	return Object.fromEntries(counted.map((event) => {
		const what = event.kind === 'earthquake' && event.magnitude !== undefined
			? `earthquake of magnitude ${event.magnitude.toFixed(1)}`
			: event.kind
		const level = event.level
			? `${event.level} alert: `
			: ''
		const text = `${level}${what}, centred ${event.distanceKm} km from the trip's destination, since ${dayName(event.date.slice(0, 10))}.`
		return [
			event.id,
			{
				state: event.level ?? 'strong',
				// An earthquake without a level stands with orange.
				rank: event.level
					? RULES.hazardLevels.indexOf(event.level) + 1
					: 1,
				sentence: (before: string | undefined) => before === undefined
					? `${text.charAt(0).toUpperCase()}${text.slice(1)}`
					: `Raised from ${before} to ${text}`,
				...event.also && { also: event.also },
				sourceWords: `The source calls it "${event.name.slice(0, 120)}" (${event.place.slice(0, 120)}).`,
				url: event.url.length <= 500 && /^https?:\/\/\S+$/.test(event.url)
					? event.url
					: RULES.hazardUrl,
			},
		]
	}))
}

/** Whether a day or event is told about: the weather on any change, a hazard when it is new or its level rose. */
function worthTelling(before: Told[string] | undefined, now: Seen): boolean {
	if (now.rank !== undefined)
		return now.rank > (before?.rank ?? 0)
	return now.state !== (before?.state ?? '')
}

/**
 * What a run sees, under the ids the trip was told about. An earthquake has an
 * id at each source, and which one a run gets depends on which source answered:
 * it keeps the id it was first told under, so it is told once.
 */
export function underToldIds(previous: Told, current: Observed): Observed {
	const named: Observed = {}
	for (const [id, now] of Object.entries(current)) {
		const names = [
			id,
			...now.also ?? [],
		]
		const known = id in previous
			? id
			: Object.keys(previous).find(told => names.includes(told) || previous[told]!.also?.some(other => names.includes(other)))
		named[known ?? id] = known === undefined || known === id
			? now
			: { ...now, also: names }
	}
	return named
}

/**
 * The told state with the changes a dead run got through added: the ledger
 * knows how each ended, whatever the source says today.
 */
export function caughtUp(previous: Told, pending: Pending, settled: string[]): Told {
	const next = { ...previous }
	for (const change of pending.filter(change => settled.includes(change.key))) {
		next[change.id] = {
			state: change.state,
			...change.rank !== undefined && { rank: change.rank },
			told: (next[change.id]?.told ?? 0) + 1,
			...also(next[change.id]?.also, change.also),
		}
	}
	return next
}

/**
 * A hazard seen without the source that gave it its level keeps the level the
 * trip was told: a source that is down has not lowered anything.
 */
export function withToldLevels(previous: Told, current: Observed, sourceIsMissing: (id: string, also?: string[]) => boolean): Observed {
	return Object.fromEntries(Object.entries(current).map(([id, now]) => {
		const before = previous[id]
		return [
			id,
			before?.rank !== undefined && now.rank !== undefined && before.rank > now.rank && sourceIsMissing(id, [
				...before.also ?? [],
				...now.also ?? [],
			])
				? { ...now, state: before.state, rank: before.rank }
				: now,
		]
	}))
}

/**
 * What changed since the trip was last told: only what is new or gone. A key
 * stays the same until its change was told, so a run that tries again does
 * not tell it twice, and differs for the next change of the same day.
 */
export function changes(previous: Told, current: Observed, about: { tripId: string, kind: RuleKind, place: string }): Change[] {
	return Object.entries(current)
		.filter(([id, now]) => worthTelling(previous[id], now))
		.sort(([a], [b]) => a.localeCompare(b))
		.map(([id, now]) => {
			const sentence = now.sentence(previous[id]?.state)
			return {
				id,
				state: now.state,
				key: `${about.tripId}:${about.kind}:${about.place}:${id}:${now.state || 'clear'}:${(previous[id]?.told ?? 0) + 1}`,
				title: sentence,
				detail: [sentence, now.sourceWords].filter(Boolean).join(' '),
				url: now.url,
				sentence,
			}
		})
}

/**
 * The state to store after a run. A change moves on only when it is `settled`
 * (told, or decided against): one that did not get through stays as it was, so
 * the next run finds it again. What needs no telling moves on silently.
 * `keep` says which days or events that were not seen this time stay: a
 * lookup that failed is not an all-clear.
 */
export function advance(previous: Told, current: Observed, changed: Change[], settled: string[], keep: (id: string, also?: string[]) => boolean): Told {
	const next: Told = {}
	for (const [id, before] of Object.entries(previous)) {
		if (!(id in current) && keep(id, before.also))
			next[id] = before
	}
	for (const [id, now] of Object.entries(current)) {
		const change = changed.find(c => c.id === id)
		const before = previous[id]
		if (change && !settled.includes(change.key)) {
			if (before)
				next[id] = before
			continue
		}
		next[id] = {
			state: now.state,
			...now.rank !== undefined && { rank: now.rank },
			told: (before?.told ?? 0) + (change ? 1 : 0),
			...also(before?.also, now.also),
		}
	}
	return next
}

function also(before: string[] | undefined, now: string[] | undefined): { also?: string[] } {
	const all = [
		...new Set([
			...before ?? [],
			...now ?? [],
		]),
	]
	return all.length > 0
		? { also: all }
		: {}
}

/** Which hazards stay in the state though this run did not see them: those a source that could not be asked knows. */
export function fromMissingSource(missing: HazardSource[]): (id: string, also?: string[]) => boolean {
	return (id, others = []) => [id, ...others].some(name => missing.some(source => name.startsWith(`${source}:`)))
}
