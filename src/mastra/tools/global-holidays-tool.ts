import type { CountryCode } from '$lib/mastra/country-list'
import type { GlobalHoliday } from '$lib/mastra/holidays'
import { CountryCodeSchema } from '$lib/mastra/country-list'
import { createTool } from '@mastra/core/tools'
import { z } from 'zod'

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

			const holidays = await getHolidays(countryCode, year)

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
				result: [],
				errorMessage: error instanceof Error ? error.message : 'Unknown error',
			}
		}
	},
})

async function getHolidays(countryCode: CountryCode, year: number): Promise<GlobalHoliday[]> {
	const res = await fetch(`https://date.nager.at/api/v3/PublicHolidays/${year}/${countryCode}`)

	if (!res.ok) {
		throw new Error('Failed to fetch global holidays')
	}

	const data = await res.json() as GlobalHoliday[]

	return data
}
