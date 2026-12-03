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
		description: 'Researches a destination from current sources and writes it up per place and trip.',
	},
	'concert-scout': {
		role: 'scout',
		description: 'Looks daily for concerts and tickets that fit upcoming trips.',
	},
	'deal-watch': {
		role: 'scout',
		description: 'Watches prices on a schedule and reports meaningful changes.',
	},
} satisfies Record<string, FleetMember>

export type FleetAgentId = keyof typeof fleet

/** Who a run is working for. Resolved by server code from the authenticated user. */
export interface RunSubject {
	orgId: string
	/** The person the run serves. */
	userId: string
	/** The trips that person is on. */
	tripIds: string[]
}

/**
 * The Knowledge scopes one run holds. Call this from server code only; scopes
 * must never come from the model or a request body.
 *
 * Every agent reads the shared brain and works on the subject's trips. Only
 * the concierge edits, and only the concierge reaches the subject's private area.
 */
export function runScopes(agentId: FleetAgentId, subject: RunSubject): string[] {
	const { orgId, userId, tripIds } = subject
	const trips = tripIds.map(id => `trip:${orgId}:${id}`)
	const scopes = [`org:${orgId}`, ...trips]
	if (fleet[agentId].role === 'concierge')
		scopes.push(`org:${orgId}:edit`, ...trips.map(trip => `${trip}:edit`), `private:${orgId}:${userId}`)
	return scopes
}
