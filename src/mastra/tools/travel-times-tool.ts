import type { TravelMode } from '../../lib/travel/routes'
import { createTool } from '@mastra/core/tools'
import { z } from 'zod'
import { explain } from '../../lib/travel/errors'
import { findLocation } from '../../lib/travel/places'
import { TRAVEL_MODES, travelTimes } from '../../lib/travel/routes'

const modes = Object.keys(TRAVEL_MODES) as [TravelMode, ...TravelMode[]]

export const travelTimesTool = createTool({
	id: 'travel-times-tool',
	description: 'Measured time and distance between every pair of up to 12 places, on foot, hiking, by bike or by car, over the real street network without traffic. There is no public transport here: for a train, metro or bus, a walking or driving time is not the answer, so ask search_transit when you hold it, or look the connection up, and say which one it is.',
	inputSchema: z.object({
		places: z.array(z.object({
			name: z.string().describe('Name or address, with the city, for example "Senso-ji, Tokyo"'),
			lat: z.number().optional().describe('Give the position when you have it from find_places'),
			lon: z.number().optional(),
		})).min(2).max(12),
		mode: z.enum(modes),
	}),
	execute: async ({ places, mode }) => {
		try {
			const points = await Promise.all(places.map(async ({ name, lat, lon }) => {
				if (lat !== undefined && lon !== undefined)
					return { lat, lon }
				return findLocation(name)
			}))
			const missing = places.filter((_, i) => !points[i]).map(place => place.name)
			if (missing.length > 0)
				return { status: 'error' as const, errorMessage: `Could not find on the map: ${missing.join(', ')}` }
			const times = await travelTimes(points.map(point => ({ lat: point!.lat, lon: point!.lon })), mode)
			return {
				status: 'success' as const,
				result: {
					// Rows and columns of `minutes` and `km` follow this order: minutes[from][to].
					// Each place comes with where it was put on the map, to use as its position.
					places: places.map((place, i) => {
						const point = points[i]!
						return {
							name: place.name,
							lat: point.lat,
							lon: point.lon,
							...('address' in point && { matched: point.address }),
							...('unsure' in point && point.unsure && { unsure: point.unsure }),
						}
					}),
					...times,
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
