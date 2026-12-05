import { createTool } from '@mastra/core/tools'
import { z } from 'zod'
import { CountryCodeSchema } from '../../lib/travel/country-list'
import { getFOContentId, getFODetails } from '../../lib/travel/foreign-office'
import { failure } from './result'

export const foreignOfficeTool = createTool({
	id: 'foreign-office-tool',
	description: 'Travel advice from the German foreign office for a country, with the link to its page and when it was read. Cite that link; never build one yourself.',
	inputSchema: z.object({
		countryCode: CountryCodeSchema,
	}),
	outputSchema: z.discriminatedUnion('status', [
		z.object({
			status: z.literal('success'),
			result: z.object({
				content: z.string(),
				url: z.string(),
				retrievedAt: z.string(),
			}),
		}),
		z.object({
			status: z.literal('error'),
			errorMessage: z.string(),
		}),
	]),
	execute: async (inputData) => {
		try {
			const contentId = await getFOContentId(inputData.countryCode)
			return {
				status: 'success' as const,
				result: await getFODetails(contentId),
			}
		}
		catch (error) {
			return failure(error)
		}
	},
})
