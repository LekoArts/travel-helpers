import { createTool } from '@mastra/core/tools'
import { z } from 'zod'
import { CountryCodeSchema } from '../../lib/travel/country-list'
import { getGlobalHolidays } from '../../lib/travel/holidays'
import { failure } from './result'

export const globalHolidaysTool = createTool({
	id: 'global-holidays-tool',
	description: 'Public holidays of a country and year.',
	inputSchema: z.object({
		countryCode: CountryCodeSchema,
		year: z.number().int().min(1900).max(2200),
	}),
	outputSchema: z.discriminatedUnion('status', [
		z.object({
			status: z.literal('success'),
			result: z.array(z.object({
				date: z.string(),
				name: z.string(),
			})),
		}),
		z.object({
			status: z.literal('error'),
			errorMessage: z.string(),
		}),
	]),
	execute: async ({ countryCode, year }) => {
		try {
			const holidays = await getGlobalHolidays(countryCode, year)
			return {
				status: 'success' as const,
				result: holidays.map(holiday => ({
					date: holiday.date,
					name: holiday.name,
				})),
			}
		}
		catch (error) {
			return failure(error)
		}
	},
})
