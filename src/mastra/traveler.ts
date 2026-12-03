import type { RequestContext } from '@mastra/core/request-context'
import type { Traveler } from '../lib/trips/access'
import process from 'node:process'
import { FLEET_PERSON, getTraveler } from '../lib/trips/access'
import { parseRoster } from '../lib/trips/roster'

/** The people and forums this deployment works for. */
export const roster = parseRoster(process.env.TRAVEL_ROSTER)

/** The traveler of a run, checked against today's roster when it is more than a day old. */
export function currentTraveler(requestContext: RequestContext): Traveler | undefined {
	return getTraveler(requestContext, Date.now(), personId =>
		personId === FLEET_PERSON || roster.people.some(person => person.id === personId))
}
