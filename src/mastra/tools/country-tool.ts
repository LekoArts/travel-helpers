import { createTool } from '@mastra/core/tools'
import { z } from 'zod'
import { getCountryInfo, getExchangeRateToEuro } from '../../lib/mastra/apis'
import { CountryBasicsSchema, CountryCodeSchema } from '../../lib/mastra/country-list'

export const countryTool = createTool({
	id: 'country-tool',
	description: 'A tool to get basic information about a country, including currency exchange rate to Euro',
	inputSchema: z.object({
		countryCode: CountryCodeSchema,
	}),
	outputSchema: z.discriminatedUnion('status', [
		z.object({
			status: z.literal('success'),
			result: CountryBasicsSchema.extend({
				exchangeRate: z.number(),
			}),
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

			const countryInfo = await getCountryInfo(countryCode)
			const exchangeRate = await getExchangeRateToEuro(Object.keys(countryInfo.currencies ?? {})[0])

			return {
				status: 'success' as const,
				result: {
					...countryInfo,
					exchangeRate,
				},
			}
		}
		catch (error) {
			return {
				status: 'error' as const,
				result: [] as [],
				errorMessage: error instanceof Error ? error.message : 'Unknown error',
			}
		}
	},
})
