import { createTool } from '@mastra/core/tools'
import { z } from 'zod'
import { explain } from '../../lib/travel/errors'
import { eventsKey, findEvents } from '../../lib/travel/events'
import { findLocation } from '../../lib/travel/places'

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD')

export const searchEventsTool = createTool({
	id: 'search-events-tool',
	description: 'Events with tickets at Ticketmaster around a place between two days: concerts, sports, theatre, comedy, with the day and time at the venue, the venue, what kind of event it is, the face-value price range when Ticketmaster lists one, whether it is on sale, and its page. Only works when Ticketmaster is set up for this fleet. It knows what Ticketmaster sells and nothing else: small venues, free events, markets, festivals and whatever another seller has are missing, and in many countries it has little. An empty answer does not mean nothing is on.',
	inputSchema: z.object({
		location: z.string().optional().describe('Place name with its country, for example "Munich, Germany". Leave out when you give coordinates.'),
		lat: z.number().min(-90).max(90).optional(),
		lon: z.number().min(-180).max(180).optional(),
		from: day.describe('First day, at the place'),
		until: day.describe('Last day, at the place'),
		radiusKm: z.number().min(1).max(200).default(30).describe('How far from the place to look'),
		keyword: z.string().optional().describe('An artist, a team or a word from the event\'s name. Leave out for everything that is on.'),
	}),
	execute: async ({ location, lat, lon, from, until, radiusKm, keyword }) => {
		try {
			if (until < from)
				return { status: 'error' as const, errorMessage: 'The last day is before the first.' }
			eventsKey()
			let around = lat !== undefined && lon !== undefined
				? { lat, lon }
				: undefined
			if (!around) {
				if (!location)
					return { status: 'error' as const, errorMessage: 'Give a place name, or both lat and lon.' }
				around = await findLocation(location)
				if (!around)
					return { status: 'error' as const, errorMessage: `Could not find "${location}" on the map` }
			}
			return {
				status: 'success' as const,
				result: await findEvents({
					lat: around.lat,
					lon: around.lon,
					radiusKm,
					from,
					until,
					keyword,
				}),
			}
		}
		catch (error) {
			return {
				status: 'error' as const,
				errorMessage: explain(error),
			}
		}
	},
})
