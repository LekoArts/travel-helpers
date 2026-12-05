import { createTool } from '@mastra/core/tools'
import { z } from 'zod'
import { explain } from '../../lib/travel/errors'
import { hazardsNear } from '../../lib/travel/hazards'
import { findLocation } from '../../lib/travel/places'

const NAMES = { gdacs: 'GDACS alerts', usgs: 'USGS earthquakes' }

export const hazardsTool = createTool({
	id: 'hazards-tool',
	description: 'Natural hazards near a place in the last days: GDACS\'s orange and red alerts for earthquakes, tropical cyclones, floods, volcanoes and wildfires, and USGS\'s earthquakes from magnitude 4.5. Each with its kind, alert level or magnitude, where, when (UTC), the distance from the place to the event\'s centre and a link to the report. A cyclone or a flood reaches far from its centre, so ask with a wide radius. It knows what has happened and what is under way, not what will come, and no droughts, storms below a cyclone, strikes or unrest. An empty list means these two sources report nothing, not that a place is safe.',
	inputSchema: z.object({
		location: z.string().optional().describe('Place name with its country, for example "Hualien, Taiwan". Leave out when you give coordinates.'),
		lat: z.number().min(-90).max(90).optional(),
		lon: z.number().min(-180).max(180).optional(),
		withinKm: z.number().int().min(50).max(1000).default(300).describe('How far from the place to look'),
		sinceDays: z.number().int().min(1).max(60).default(14).describe('How many days back'),
	}),
	execute: async ({ location, lat, lon, withinKm = 300, sinceDays = 14 }) => {
		try {
			let point = lat !== undefined && lon !== undefined
				? { lat, lon }
				: undefined
			let place: string | undefined
			if (!point) {
				if (!location)
					return { status: 'error' as const, errorMessage: 'Give a place name, or both lat and lon.' }
				const found = await findLocation(location)
				if (!found)
					return { status: 'error' as const, errorMessage: `Could not find "${location}" on the map` }
				point = { lat: found.lat, lon: found.lon }
				place = found.address
			}
			const { events, missing, retrievedAt } = await hazardsNear({ ...point, withinKm, sinceDays })
			return {
				status: 'success' as const,
				result: {
					...(place && { place }),
					withinKm,
					sinceDays,
					events,
					...(missing.length > 0 && {
						notAsked: missing.map(source => `${NAMES[source]} could not be reached, so what they would report is unknown.`),
					}),
					retrievedAt,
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
