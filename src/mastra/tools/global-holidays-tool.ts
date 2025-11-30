import type { CountryCode } from '$lib/utils/country-list'
import type { GlobalHoliday } from '$lib/utils/holidays'
import { CountryCodeSchema } from '$lib/utils/country-list'
import { createTool } from '@mastra/core/tools'
import { z } from 'zod'

export const globalHolidaysTool = createTool({
	id: 'global-holidays-tool',
	description: 'A tool to get global public holidays of a country (current year).',
	inputSchema: z.object({
		countryCode: CountryCodeSchema,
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
			const { countryCode } = inputData

			const holidays = await getHolidays(countryCode)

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

async function getHolidays(countryCode: CountryCode): Promise<GlobalHoliday[]> {
	const currentYear = new Date().getFullYear()
	const res = await fetch(`https://date.nager.at/api/v3/PublicHolidays/${currentYear}/${countryCode}`)

	if (!res.ok) {
		throw new Error('Failed to fetch global holidays')
	}

	const data = await res.json() as GlobalHoliday[]

	return data
}
