import { createTool } from '@mastra/core/tools'
import { z } from 'zod'
import { getFOContentId, getFODetails } from '../../lib/travel/apis'
import { CountryCodeSchema } from '../../lib/travel/country-list'

export const foreignOfficeTool = createTool({
	id: 'foreign-office-tool',
	description: 'A tool to get information about a country from the german foreign office',
	inputSchema: z.object({
		countryCode: CountryCodeSchema,
	}),
	outputSchema: z.discriminatedUnion('status', [
		z.object({
			status: z.literal('success'),
			result: z.string(),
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

			const contentId = await getFOContentId(countryCode)
			const summary = await getFODetails(contentId)

			return {
				status: 'success' as const,
				result: summary,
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
