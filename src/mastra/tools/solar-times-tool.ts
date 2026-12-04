import { createTool } from '@mastra/core/tools'
import { z } from 'zod'
import { explain } from '../../lib/travel/errors'
import { findLocation } from '../../lib/travel/places'
import { solarTimes } from '../../lib/travel/solar'

export const solarTimesTool = createTool({
	id: 'solar-times-tool',
	description: 'Sunrise, sunset, solar noon, the golden hour and the blue hour (civil dawn and dusk) for a place on a date, on the place\'s own clock, and the compass bearing where the sun rises and sets. Calculated, so it works for any date, years ahead included. A time that is null does not happen that day: far north or south the sun can stay up or down all day. It knows nothing of clouds or of hills in the way.',
	inputSchema: z.object({
		location: z.string().optional().describe('Place name, for example "Taipei 101". Leave out when you give coordinates.'),
		lat: z.number().min(-90).max(90).optional(),
		lon: z.number().min(-180).max(180).optional(),
		timezone: z.string().optional().describe('IANA time zone for coordinates, such as "Asia/Taipei". Without it the times are in UTC.'),
		date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD').describe('The day at the place'),
	}),
	execute: async ({ location, lat, lon, timezone, date }) => {
		try {
			if (lat !== undefined && lon !== undefined) {
				return {
					status: 'success' as const,
					result: solarTimes({
						lat,
						lon,
						date,
						timezone: timezone ?? 'UTC',
					}),
				}
			}
			if (!location)
				return { status: 'error' as const, errorMessage: 'Give a place name, or both lat and lon.' }
			const place = await findLocation(location)
			if (!place)
				return { status: 'error' as const, errorMessage: `Could not find "${location}" on the map` }
			return {
				status: 'success' as const,
				result: {
					place: place.address,
					...solarTimes({ ...place, date, timezone: place.timezone || 'UTC' }),
				},
			}
		}
		catch (error) {
			return {
				status: 'error' as const,
				errorMessage: error instanceof RangeError
					? `Not a date or time zone that exists: ${date}${timezone
						? `, ${timezone}`
						: ''}`
					: explain(error),
			}
		}
	},
})
