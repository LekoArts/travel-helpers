import { createTool } from '@mastra/core/tools'
import { z } from 'zod'
import { getGlobalHolidays } from '../../lib/travel/apis'
import { CountryCodeSchema } from '../../lib/travel/country-list'

export const globalHolidaysTool = createTool({
	id: 'global-holidays-tool',
	description: 'A tool to get global public holidays of a country',
	inputSchema: z.object({
		countryCode: CountryCodeSchema,
		year: z.number(),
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
			result: z.tuple([]),
			errorMessage: z.string().optional(),
		}),
	]),
	execute: async (inputData) => {
		try {
			const { countryCode, year } = inputData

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
			return {
				status: 'error' as const,
				result: [] as [],
				errorMessage: error instanceof Error
					? error.message
					: 'Unknown error',
			}
		}
	},
})
