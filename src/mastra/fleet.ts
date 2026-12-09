import type { Traveler } from '../lib/trips/access'

/**
 * The fleet roster: the one trusted place that says which agents exist, what
 * persona role each has, and which Knowledge scopes a run of it holds.
 *
 * Keys are the agent IDs and must match the registration keys in `index.ts`.
 * The Knowledge setup runbook reads agent IDs and persona roles from here.
 * See `docs/architecture/agent-fleet.html`.
 */

/** Persona roles. Each maps to a shared `agent:persona:role:<role>#rules` page in Knowledge. */
export type FleetRole = 'concierge' | 'specialist' | 'scout'

export interface FleetMember {
	/** Set as `metadata.persona.role` on the agent. */
	role: FleetRole
	/** What the agent is for, in one line. Shown to the concierge on `org#fleet`. */
	description: string
}

export const fleet = {
	'concierge': {
		role: 'concierge',
		description: 'Talks to the traveler, asks other agents for work, and decides what to pass on.',
	},
	'flights': {
		role: 'specialist',
		description: 'Finds and compares flight options for a trip.',
	},
	'destination-research': {
		role: 'specialist',
		description: 'Researches a destination and what to do there: sights, activities, neighbourhoods, practical matters. Uses the map and a travel guide before the web.',
	},
	'transport': {
		role: 'specialist',
		description: 'Works out how to get there without flying and how to get around: trains, buses, ferries, cars, airport transfers, passes. Looks up public transport in published timetables and measures walking, cycling and driving times.',
	},
	'itinerary': {
		role: 'specialist',
		description: 'Writes the day-by-day plan of a trip. Reached through plan_trip, which checks the plan, not through ask_agent.',
	},
	'accommodation': {
		role: 'specialist',
		description: 'Works out where to stay: which part of town and which places, with measured ways to what the trip is about.',
	},
	'food': {
		role: 'specialist',
		description: 'Works out what and where to eat and drink, fitted to the travelers and the plan.',
	},
	'budget': {
		role: 'specialist',
		description: 'Works out what the trip costs from found prices and estimates, and adds it up per person, day and category.',
	},
	'requirements': {
		role: 'specialist',
		description: 'Works out what a traveler needs to enter a country and stay safe there: visas, entry forms, passport validity, customs, permits, advisories, recent natural hazards, emergency numbers. Needs the nationality in the question.',
	},
	'photography': {
		role: 'specialist',
		description: 'Works out where and when the light is good and what a walk outdoors takes: viewpoints, sunrise and sunset spots, the direction of the light, trails.',
	},
	'event-scout': {
		role: 'scout',
		description: 'Looks for what is on during a trip that fits its travelers: concerts, festivals, exhibitions, sports, markets.',
	},
	'deal-watch': {
		role: 'scout',
		description: 'Watches the prices that matter for a trip and reports meaningful changes.',
	},
} satisfies Record<string, FleetMember>

export type FleetAgentId = keyof typeof fleet

/**
 * Who or what a run is working for. Resolved by server code, never by the model.
 *
 * A person run (someone's DM) names the person and all their trips. A trip run
 * (a trip's channel, or a scheduled scout) names one trip and no person.
 */
export interface RunSubject {
	orgId: string
	/** The person the run serves. Absent on a trip run, which then holds no private area. */
	userId?: string
	/** The trips the run may work on: all of a person's trips, or the single trip of a trip run. */
	tripIds: string[]
}

/**
 * The Knowledge scopes one run holds. Call this from server code only; scopes
 * must never come from the model or a request body.
 *
 * Every agent reads the shared brain and works on the subject's trips. Only
 * the concierge edits, and only a concierge run for a person reaches a private area.
 */
export function runScopes(agentId: FleetAgentId, subject: RunSubject): string[] {
	const { orgId, userId, tripIds } = subject
	const trips = tripIds.map(id => tripScope(orgId, id))
	const scopes = [`org:${orgId}`, ...trips]
	if (fleet[agentId].role === 'concierge') {
		scopes.push(`org:${orgId}:edit`, ...trips.map(trip => `${trip}:edit`))
		if (userId)
			scopes.push(`private:${orgId}:${userId}`)
	}
	return scopes
}

/** A trip's scope in Knowledge. Its own page, at this address, is the trip page. */
export function tripScope(orgId: string, tripId: string): string {
	return `trip:${orgId}:${tripId}`
}

/**
 * The scope of a place in Knowledge, by its town or city and country, such as
 * `place:<org>:lisbon-pt`. Built in code from the map's answer, so one city
 * always lands in one scope. Any run of the org may read it and add pages and
 * notes; only the concierge edits. Undefined when the name has no letter or
 * digit left, or the country code is not two letters.
 */
export function placeScope(orgId: string, city: string, countryCode: string): string | undefined {
	const name = city.normalize('NFKD').replace(/[\u0300-\u036F]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
	const country = countryCode.toLowerCase()
	if (!name || !/^[a-z]{2}$/.test(country))
		return undefined
	return `place:${orgId}:${name}-${country}`
}

/**
 * The final scopes of a run started by a traveler the gate let in.
 *
 * In a trip post the run works for the trip and holds nobody's private area,
 * because everyone on the trip reads the answer. In a DM it works for the
 * person. Memory's own `resource:` and `thread:` scopes pass through; every
 * other incoming scope is dropped, so a caller cannot hand itself access.
 */
export function travelerScopes(agentId: FleetAgentId, orgId: string | undefined, traveler: Traveler | undefined, incoming: string[]): string[] {
	const memory = incoming.filter(scope => scope.startsWith('resource:') || scope.startsWith('thread:'))
	if (!orgId || !traveler)
		return memory
	const subject: RunSubject = traveler.place === 'dm'
		? { orgId, userId: traveler.personId, tripIds: traveler.tripIds }
		: { orgId, tripIds: traveler.tripIds }
	return [
		...memory,
		...runScopes(agentId, subject),
	]
}
