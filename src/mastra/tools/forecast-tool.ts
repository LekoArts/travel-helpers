import { createTool } from '@mastra/core/tools'
import { z } from 'zod'
import { explain } from '../../lib/travel/errors'
import { getForecast } from '../../lib/travel/forecast'
import { findLocation } from '../../lib/travel/places'

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD')

export const forecastTool = createTool({
	id: 'forecast-tool',
	description: 'The weather forecast for a place, day by day: conditions, high and low, rain, wind, UV, sunrise and sunset, and flags decided by fixed limits: rain, storm, wind, heat, cold, high-uv, each with the number behind it. A day without flags has nothing to warn of. Reaches 16 days ahead and no further. For later dates it says so; use the weather tool for what is typical then, and call that typical, not a forecast.',
	inputSchema: z.object({
		location: z.string().describe('City or place name, for example "Lisbon"'),
		startDate: isoDate,
		endDate: isoDate,
	}),
	execute: async ({ location, startDate, endDate }) => {
		try {
			const place = await findLocation(location)
			if (!place)
				return { status: 'error' as const, errorMessage: `Could not find "${location}" on the map` }
			return {
				status: 'success' as const,
				result: {
					place: place.address,
					timezone: place.timezone,
					...await getForecast(place, startDate, endDate),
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
