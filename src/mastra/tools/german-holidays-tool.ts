import type { GermanHoliday } from '$lib/mastra/holidays'
import { GermanStateCodeSchema, getLocalGermanHolidays } from '$lib/mastra/holidays'
import { createTool } from '@mastra/core/tools'
import { z } from 'zod'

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

			const holidays = await getHolidays()
			const localHolidays = getLocalGermanHolidays(holidays, state)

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
				result: [],
				errorMessage: error instanceof Error ? error.message : 'Unknown error',
			}
		}
	},
})

async function getHolidays(): Promise<GermanHoliday[]> {
	const res = await fetch('https://get.api-feiertage.de/')

	if (!res.ok) {
		throw new Error('Failed to fetch German holidays')
	}

	const data = await res.json() as { status: string, feiertage: GermanHoliday[] }

	if (data.status !== 'success') {
		throw new Error('Failed to fetch German holidays')
	}

	return data.feiertage
}
