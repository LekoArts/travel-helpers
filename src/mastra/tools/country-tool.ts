import { createTool } from '@mastra/core/tools'
import { z } from 'zod'
import { getCountryInfo } from '../../lib/travel/countries'
import { CountryCodeSchema } from '../../lib/travel/country-list'

export const countryTool = createTool({
	id: 'country-tool',
	description: 'Basic facts about a country: capital, region, currencies, languages, time zones, calling code, driving side, measurement system, population and neighbouring countries.',
	inputSchema: z.object({
		countryCode: CountryCodeSchema.describe('ISO 3166-1 alpha-2 code, for example "JP"'),
	}),
	execute: async ({ countryCode }) => {
		try {
			return {
				status: 'success' as const,
				result: await getCountryInfo(countryCode),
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
