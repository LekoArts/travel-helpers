import type { RequestContext } from '@mastra/core/request-context'
import type { Traveler } from '../lib/trips/access'
import process from 'node:process'
import { database } from '../lib/db'
import { FLEET_PERSON, getTraveler } from '../lib/trips/access'
import { parseRoster } from '../lib/trips/roster'
import { createDatabaseTripStore } from '../lib/trips/store'

/** The people and forums this deployment works for. */
export const roster = parseRoster(process.env.TRAVEL_ROSTER)

/** Trips, and who is on them. */
export const trips = createDatabaseTripStore(database)

/** The traveler of a run, checked against today's roster when it is more than a day old. */
export function currentTraveler(requestContext: RequestContext): Traveler | undefined {
	return getTraveler(requestContext, Date.now(), personId =>
		personId === FLEET_PERSON || roster.people.some(person => person.id === personId))
}
