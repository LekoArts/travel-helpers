import { createTool } from '@mastra/core/tools'
import { z } from 'zod'
import { AIRPORTS_SOURCE, nearestAirports } from '../../lib/travel/airports'
import { explain } from '../../lib/travel/errors'
import { findLocation } from '../../lib/travel/places'

/** The most airports one answer holds. */
const MAX_AIRPORTS = 12

export const findAirportsTool = createTool({
	id: 'find-airports-tool',
	description: 'The airports with scheduled flights near a place, nearest first: IATA code, name, city, country, size (large, medium, small) and the distance in a straight line. From a list kept with this fleet, so it costs nothing and has no flights, airlines or routes in it: it says which airports to search from and to, not what flies there. The distance is as the crow flies; the way on the ground is longer.',
	inputSchema: z.object({
		location: z.string().optional().describe('Place name with its country, for example "Lisbon, Portugal". Leave out when you give coordinates.'),
		lat: z.number().min(-90).max(90).optional(),
		lon: z.number().min(-180).max(180).optional(),
		withinKm: z.number().min(1).max(500).default(100).describe('How far from the place an airport may be'),
	}),
	execute: async ({ location, lat, lon, withinKm }) => {
		try {
			let around = lat !== undefined && lon !== undefined
				? { lat, lon }
				: undefined
			let place: string | undefined
			if (!around) {
				if (!location)
					return { status: 'error' as const, errorMessage: 'Give a place name, or both lat and lon.' }
				const found = await findLocation(location)
				if (!found)
					return { status: 'error' as const, errorMessage: `Could not find "${location}" on the map` }
				around = found
				place = found.address
			}
			return {
				status: 'success' as const,
				result: {
					...(place && { place }),
					airports: nearestAirports({ lat: around.lat, lon: around.lon, withinKm }).slice(0, MAX_AIRPORTS),
					source: AIRPORTS_SOURCE,
				},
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
