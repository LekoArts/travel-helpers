import type { WatchSchedules } from '../../lib/trips/watches'
import type { FleetAgentId } from '../fleet'
import { createTool } from '@mastra/core/tools'
import { z } from 'zod'
import { explain } from '../../lib/travel/errors'
import { findLocation } from '../../lib/travel/places'
import { isRuleKind, listWatches, RULE_KINDS, startWatch, stopWatch } from '../../lib/trips/watches'
import { fleet } from '../fleet'
import { currentTraveler } from '../traveler'

const scouts = (Object.keys(fleet) as FleetAgentId[]).filter(id => fleet[id].role === 'scout')

const RULES = {
	weather: 'Tells the trip when the forecast for one of its days starts or stops showing rain, storm, heat, frost or strong wind. Looks up to 16 days ahead.',
	hazards: 'Tells the trip about an orange or red disaster alert, or an earthquake from magnitude 6, within 300 km of the destination.',
} as const
const kinds: [string, ...string[]] = [
	...RULE_KINDS,
	...scouts,
]

/**
 * Scouts run for a trip only when someone on it asked. The trip is the one
 * whose post the conversation is in; the model cannot name another.
 */
export const watchTripTool = createTool({
	id: 'watch-trip-tool',
	description: `See, start, change or stop what is watched for this trip. Nothing is watched until a traveler asks. Each scout searches the web on every run, so its watch costs money until the trip's last day. Scouts:\n${scouts.map(id => `- ${id}: ${fleet[id].description}`).join('\n')}\nWatched by rule, with no web search and no model unless something changed:\n${RULE_KINDS.map(kind => `- ${kind}: ${RULES[kind]}`).join('\n')}`,
	inputSchema: z.object({
		action: z.enum(['list', 'start', 'stop']).describe('start also changes a watch that is already running'),
		scout: z.enum(kinds).optional().describe('Needed to start or stop: a scout, or weather or hazards'),
		every: z.enum(['daily', 'weekly']).optional().describe('Needed to start. Runs at 07:00 Berlin time, weekly on Mondays'),
		tripEnds: z.string().optional().describe('Needed to start. The trip\'s last day as YYYY-MM-DD; the watch ends with it'),
		destination: z.string().optional().describe('Needed to start weather or hazards. The place with its country, for example "Lisboa, Portugal"'),
		tripStarts: z.string().optional().describe('Needed to start weather or hazards. The trip\'s first day as YYYY-MM-DD'),
	}),
	// `watchedAt` is where the map put the destination: say it, so a wrong match is seen.
	execute: async ({ action, scout, every, tripEnds, destination, tripStarts }, { mastra, requestContext }) => {
		const traveler = requestContext && currentTraveler(requestContext)
		if (!mastra || !traveler?.tripId || traveler.place !== 'trip')
			return { status: 'error' as const, errorMessage: 'Watches belong to one trip. This only works in the trip\'s forum post.' }
		const schedules: WatchSchedules = mastra.schedules
		const tripId = traveler.tripId

		try {
			if (action === 'start') {
				if (!scout || !every || !tripEnds)
					return { status: 'error' as const, errorMessage: 'Starting a watch needs the scout, how often, and the trip\'s last day. Ask the traveler for what is missing.' }
				let place: { lat: number, lon: number, from: string } | undefined
				let watchedAt: string | undefined
				if (isRuleKind(scout)) {
					if (!destination || !tripStarts)
						return { status: 'error' as const, errorMessage: 'This watch needs the destination and the trip\'s first day. Ask the traveler for what is missing.' }
					const found = await findLocation(destination).catch((error: unknown) => explain(error))
					if (typeof found === 'string')
						return { status: 'error' as const, errorMessage: found }
					if (!found)
						return { status: 'error' as const, errorMessage: `The map does not know "${destination}". Try the place with its country.` }
					place = { lat: found.lat, lon: found.lon, from: tripStarts }
					watchedAt = found.address
				}
				const result = await startWatch(schedules, tripId, scout, every, tripEnds, Date.now(), place)
				if (!result.started)
					return { status: 'error' as const, errorMessage: result.reason }
				if (watchedAt !== undefined) {
					return {
						status: 'success' as const,
						result: { watches: await listWatches(schedules, tripId), watchedAt },
					}
				}
			}
			if (action === 'stop') {
				if (!scout)
					return { status: 'error' as const, errorMessage: 'Say which scout to stop.' }
				if (!await stopWatch(schedules, tripId, scout))
					return { status: 'error' as const, errorMessage: `${scout} was not watching this trip.` }
			}
			return {
				status: 'success' as const,
				result: { watches: await listWatches(schedules, tripId) },
			}
		}
		catch (error) {
			return {
				status: 'error' as const,
				errorMessage: `Could not change the watches: ${error instanceof Error
					? error.message
					: 'unknown error'}`,
			}
		}
	},
})
