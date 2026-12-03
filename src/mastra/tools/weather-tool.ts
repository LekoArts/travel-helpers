import { createTool } from '@mastra/core/tools'
import { z } from 'zod'
import { geocodeLocation } from '../../lib/travel/geocoding'
import { getWeatherData } from '../../lib/travel/weather'

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD')

export const weatherTool = createTool({
	id: 'weather-tool',
	description: 'Typical weather at a place for a date range, from five years of history, plus the seasonal forecast when the dates are close enough.',
	inputSchema: z.object({
		location: z.string().describe('City or place name, for example "Lisbon"'),
		startDate: isoDate,
		endDate: isoDate,
	}),
	execute: async ({ location, startDate, endDate }) => {
		try {
			const place = await geocodeLocation(location)
			if (!place)
				return { status: 'error' as const, errorMessage: `Could not find "${location}"` }

			return {
				status: 'success' as const,
				result: await getWeatherData(place.latitude, place.longitude, startDate, endDate),
			}
		}
		catch (error) {
			return {
				status: 'error' as const,
				errorMessage: error instanceof Error
					? error.message
					: 'Unknown error',
			}
		}
	},
})
