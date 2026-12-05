import type { WatchSchedules } from '../../lib/trips/watches'
import type { FleetAgentId } from '../fleet'
import { createTool } from '@mastra/core/tools'
import { z } from 'zod'
import { listWatches, startWatch, stopWatch } from '../../lib/trips/watches'
import { fleet } from '../fleet'
import { currentTraveler } from '../traveler'

const scouts = (Object.keys(fleet) as FleetAgentId[]).filter(id => fleet[id].role === 'scout')

/**
 * Scouts run for a trip only when someone on it asked. The trip is the one
 * whose post the conversation is in; the model cannot name another.
 */
export const watchTripTool = createTool({
	id: 'watch-trip-tool',
	description: `See, start, change or stop what the scout agents watch for this trip. Nothing is watched until a traveler asks. Each scout searches the web on every run, so a watch costs money until the trip's last day. Scouts:\n${scouts.map(id => `- ${id}: ${fleet[id].description}`).join('\n')}`,
	inputSchema: z.object({
		action: z.enum(['list', 'start', 'stop']).describe('start also changes a watch that is already running'),
		scout: z.enum(scouts as [FleetAgentId, ...FleetAgentId[]]).optional().describe('Needed to start or stop'),
		every: z.enum(['daily', 'weekly']).optional().describe('Needed to start. Runs at 07:00 Berlin time, weekly on Mondays'),
		tripEnds: z.string().optional().describe('Needed to start. The trip\'s last day as YYYY-MM-DD; the watch ends with it'),
	}),
	execute: async ({ action, scout, every, tripEnds }, { mastra, requestContext }) => {
		const traveler = requestContext && currentTraveler(requestContext)
		if (!mastra || !traveler?.tripId || traveler.place !== 'trip')
			return { status: 'error' as const, errorMessage: 'Watches belong to one trip. This only works in the trip\'s forum post.' }
		const schedules: WatchSchedules = mastra.schedules
		const tripId = traveler.tripId

		try {
			if (action === 'start') {
				if (!scout || !every || !tripEnds)
					return { status: 'error' as const, errorMessage: 'Starting a watch needs the scout, how often, and the trip\'s last day. Ask the traveler for what is missing.' }
				const result = await startWatch(schedules, tripId, scout, every, tripEnds)
				if (!result.started)
					return { status: 'error' as const, errorMessage: result.reason }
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
