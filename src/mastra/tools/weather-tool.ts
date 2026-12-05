import { createTool } from '@mastra/core/tools'
import { z } from 'zod'
import { getForecast } from '../../lib/travel/forecast'
import { findLocation } from '../../lib/travel/places'
import { getWeatherData } from '../../lib/travel/weather'
import { failure, notFound } from './result'

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD')

/** A real calendar day, not merely twelve digits in the right places. */
function isCalendarDay(value: string): boolean {
	const parsed = new Date(`${value}T00:00:00Z`)
	return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value
}

function rangeProblem(startDate: string, endDate: string): string | undefined {
	if (!isCalendarDay(startDate) || !isCalendarDay(endDate))
		return 'Use two real dates in YYYY-MM-DD form.'
	if (endDate < startDate)
		return 'The end date must not be before the start date.'
}

export const weatherTool = createTool({
	id: 'weather-tool',
	description: 'Weather at a place for a date range, chosen by how far away the dates are. Within 16 days it is the daily forecast: conditions, high and low, rain, wind, UV, sunrise and sunset, and the day flags decided by fixed limits. Later, or in the past, it is what is typical then from five years of history, plus the seasonal outlook, and must be called typical, not a forecast.',
	inputSchema: z.object({
		location: z.string().describe('City or place name, for example "Lisbon"'),
		startDate: isoDate,
		endDate: isoDate,
	}),
	execute: async ({ location, startDate, endDate }) => {
		const problem = rangeProblem(startDate, endDate)
		if (problem)
			return { status: 'error' as const, errorMessage: problem }

		try {
			const place = await findLocation(location)
			if (!place)
				return notFound(location)

			const forecast = await getForecast(place, startDate, endDate)
			if (forecast.available) {
				return {
					status: 'success' as const,
					result: {
						kind: 'forecast' as const,
						place: place.address,
						timezone: place.timezone,
						forecast,
					},
				}
			}

			return {
				status: 'success' as const,
				result: {
					kind: 'typical' as const,
					place: place.address,
					timezone: place.timezone,
					typical: await getWeatherData(place.lat, place.lon, startDate, endDate),
					forecastUnavailable: forecast.reason,
				},
			}
		}
		catch (error) {
			return failure(error)
		}
	},
})
