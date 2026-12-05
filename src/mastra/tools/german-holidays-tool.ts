import { createTool } from '@mastra/core/tools'
import { z } from 'zod'
import { filterLocalGermanHolidays, GermanStateCodeSchema, getGermanHolidays } from '../../lib/travel/holidays'
import { failure } from './result'

export const germanHolidaysTool = createTool({
	id: 'german-holidays-tool',
	description: 'Public holidays in Germany for one state, including nationwide holidays.',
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
			errorMessage: z.string(),
		}),
	]),
	execute: async ({ state }) => {
		try {
			const holidays = await getGermanHolidays()
			return {
				status: 'success' as const,
				result: filterLocalGermanHolidays(holidays, state).map(holiday => ({
					date: holiday.date,
					name: holiday.fname,
				})),
			}
		}
		catch (error) {
			return failure(error)
		}
	},
})
