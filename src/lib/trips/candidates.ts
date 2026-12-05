import type { Issue, Plan } from './plan'
import { z } from 'zod'

/** How many candidates one research answer may hold. More than a few days take, and no more than a planner reads. */
export const MAX_CANDIDATES = 80

/** The most candidates the planner is handed for one day. */
export const CANDIDATES_PER_DAY = 12

/**
 * A place worth considering for a day plan. Every field is data about the
 * place: none names a tool, a trip or a scope, so nothing read from the web
 * or a page gets further than the planner's reading.
 */
export const candidateSchema = z.object({
	name: z.string().min(1).describe('The place\'s name as find_places or its own page gives it'),
	kind: z.enum(['sight', 'activity', 'meal']).describe('sight: something to look at or visit. activity: something to do. meal: somewhere to eat or drink'),
	lat: z.number().min(-90).max(90).nullable().describe('From find_places or travel_times. Null when you do not have the position; never guess one'),
	lon: z.number().min(-180).max(180).nullable(),
	wikidata: z.string().regex(/^Q\d+$/).nullable().describe('The Wikidata id find_places gave, such as Q215003. Null when it gave none'),
	openingHours: z.string().nullable().describe('Opening hours exactly as find_places, the place\'s own page or the place\'s page in Knowledge gave them. Null when you have none'),
	hoursSource: z.enum(['map', 'official', 'none']).describe('map for find_places, official for the place\'s own page or "Hours confirmed" in Knowledge, none without hours'),
	notability: z.number().int().nonnegative().nullable().describe('The count find_places gave with rank notable. Null when it gave none'),
	outdoor: z.boolean().describe('True when rain or a storm would spoil it'),
	why: z.string().describe('One sentence: why it suits these travelers'),
	source: z.enum(['knowledge', 'map', 'guide', 'web']).describe('Where you have it from. knowledge for what the place\'s page in Knowledge already held'),
})
export type Candidate = z.infer<typeof candidateSchema>

export const researchSchema = z.object({
	candidates: z.array(candidateSchema),
})

/** A name without case, accents and punctuation, so that "Torre de Belém" and "torre de belem" are one. */
export function normalise(name: string): string {
	return name.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
}

/** The names a place goes by: `Belém Tower (Torre de Belém)` is known as both, and as the whole. */
function namesOf(name: string): string[] {
	const open = name.indexOf('(')
	const inBrackets = open > 0 && name.trimEnd().endsWith(')')
		? [
				name.slice(0, open),
				name.trimEnd().slice(open + 1, -1),
			]
		: []
	return [
		...new Set([name, ...inBrackets].map(normalise).filter(Boolean)),
	]
}

const EARTH_M = 6_371_000
function metresBetween(a: { lat: number, lon: number }, b: { lat: number, lon: number }): number {
	const rad = (deg: number): number => deg * Math.PI / 180
	const h = Math.sin(rad(b.lat - a.lat) / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lon - a.lon) / 2) ** 2
	return 2 * EARTH_M * Math.asin(Math.sqrt(h))
}

/** Two entries with one name are one place when they stand this close, in metres. */
export const SAME_PLACE_M = 75

const HOURS_RANK = { official: 2, map: 1, none: 0 } as const
const SOURCE_RANK = {
	knowledge: 3,
	map: 2,
	guide: 1,
	web: 0,
} as const

function samePlace(a: Candidate, b: Candidate): boolean {
	if (a.wikidata && b.wikidata)
		return a.wikidata === b.wikidata
	if (normalise(a.name) !== normalise(b.name))
		return false
	// One name, and one of the two has no position to tell them apart by: taken as one place.
	if (a.lat === null || a.lon === null || b.lat === null || b.lon === null)
		return true
	return metresBetween({ lat: a.lat, lon: a.lon }, { lat: b.lat, lon: b.lon }) <= SAME_PLACE_M
}

/** One entry out of two for the same place: the first one's words, and whatever either knows. */
function join(a: Candidate, b: Candidate): Candidate {
	// Hours that are there before none, then the better source.
	const hours = b.openingHours?.trim() && (!a.openingHours?.trim() || HOURS_RANK[b.hoursSource] > HOURS_RANK[a.hoursSource])
		? b
		: a
	const located = a.lat !== null && a.lon !== null
		? a
		: b
	return {
		...a,
		lat: located.lat,
		lon: located.lon,
		wikidata: a.wikidata ?? b.wikidata,
		openingHours: hours.openingHours,
		hoursSource: hours.hoursSource,
		notability: a.notability === null
			? b.notability
			: b.notability === null
				? a.notability
				: Math.max(a.notability, b.notability),
		outdoor: a.outdoor || b.outdoor,
		why: a.why.trim() || b.why,
		source: SOURCE_RANK[b.source] > SOURCE_RANK[a.source]
			? b.source
			: a.source,
	}
}

/**
 * Several lists as one, each place once. Two entries are one place when they
 * carry the same Wikidata id, or else the same name (case, accents and
 * punctuation aside) no more than `SAME_PLACE_M` apart. Two different names
 * are never merged for standing close: a museum and the café in it are two
 * places. Order is kept: a place stands where it was first named.
 */
export function mergeCandidates(lists: Candidate[][]): Candidate[] {
	const merged: Candidate[] = []
	for (const candidate of lists.flat()) {
		const at = merged.findIndex(earlier => samePlace(earlier, candidate))
		if (at === -1)
			merged.push(candidate)
		else
			merged[at] = join(merged[at]!, candidate)
	}
	return merged
}

/** Whether a place is one the travelers named as visited. Only a name they gave counts: nothing is assumed visited. */
export function wasVisited(name: string, visited: string[]): boolean {
	const been = new Set(visited.flatMap(namesOf))
	return namesOf(name).some(known => been.has(known))
}

/** How many of the travelers' interests a candidate's name, kind and reason speak of. */
function interestMatch(candidate: Candidate, interests: string[]): number {
	const text = ` ${normalise(`${candidate.name} ${candidate.kind} ${candidate.why}`)} `
	return new Set(interests.map(normalise).filter(interest => interest && text.includes(` ${interest} `))).size
}

/**
 * Candidates in the order a planner should read them. With `wantNew`, places
 * the travelers named as visited are left out; without it they stay. Then:
 * the more of the travelers' interests a place speaks to, the earlier; among
 * those, the better known first (a place with no count comes after every
 * place with one); among those, a kind that has come up less so far, so that
 * the top of the list is not ten churches; and at last by name, so that the
 * same candidates always come out in the same order.
 */
export function rankCandidates(candidates: Candidate[], { interests, visited, wantNew }: { interests: string[], visited: string[], wantNew: boolean }): Candidate[] {
	const left = candidates
		.filter(candidate => !wantNew || !wasVisited(candidate.name, visited))
		.map(candidate => ({
			candidate,
			match: interestMatch(candidate, interests),
			known: candidate.notability ?? -1,
		}))
	const ranked: Candidate[] = []
	const taken: Record<string, number> = {}
	while (left.length > 0) {
		let best = 0
		for (let i = 1; i < left.length; i++) {
			const a = left[i]!
			const b = left[best]!
			const order = b.match - a.match
				|| b.known - a.known
				|| (taken[a.candidate.kind] ?? 0) - (taken[b.candidate.kind] ?? 0)
				|| normalise(a.candidate.name).localeCompare(normalise(b.candidate.name), 'en')
			if (order < 0)
				best = i
		}
		const [{ candidate }] = left.splice(best, 1) as [typeof left[number]]
		taken[candidate.kind] = (taken[candidate.kind] ?? 0) + 1
		ranked.push(candidate)
	}
	return ranked
}

/**
 * What is wrong with a plan for travelers who want only places new to them:
 * each stop that is a place they named as visited.
 */
export function visitedStops(plan: Plan, visited: string[]): Issue[] {
	return plan.days.flatMap(day => day.stops
		.filter(stop => !stop.fixed && (stop.kind === 'sight' || stop.kind === 'activity' || stop.kind === 'meal') && wasVisited(stop.name, visited))
		.map(stop => ({
			severity: 'error' as const,
			date: day.date,
			message: `"${stop.name}" is a place the travelers have been to, and they want places new to them. Leave it out.`,
		})))
}
