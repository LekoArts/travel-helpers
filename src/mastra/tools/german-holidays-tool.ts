import { createTool } from '@mastra/core/tools'
import { z } from 'zod'
import { getGermanHolidays } from '../../lib/travel/apis'
import { filterLocalGermanHolidays, GermanStateCodeSchema } from '../../lib/travel/holidays'

export const germanHolidaysTool = createTool({
	id: 'german-holidays-tool',
	description: 'A tool to get public holidays in Germany for a specific state (current year + 2 years in future)',
	inputSchema: z.object({
		state: GermanStateCodeSchema,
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
			const { state } = inputData

			const holidays = await getGermanHolidays()
			const localHolidays = filterLocalGermanHolidays(holidays, state)

			return {
				status: 'success' as const,
				result: localHolidays.map(holiday => ({
					date: holiday.date,
					name: holiday.fname,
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
