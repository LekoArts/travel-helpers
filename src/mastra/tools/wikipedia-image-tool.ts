import { createTool } from '@mastra/core/tools'
import { z } from 'zod'
import { getWikipediaImage } from '../../lib/travel/apis'

export const wikipediaImageTool = createTool({
	id: 'wikipedia-image-tool',
	description: 'A tool to fetch the highest resolution lead image from a Wikipedia article. Automatically searches for the correct article if needed. Works with exact titles (e.g., "Eiffel Tower") or search queries (e.g., "croissant", "louvre museum").',
	inputSchema: z.object({
		title: z.string().describe('The name or search query for the Wikipedia article (e.g., "Eiffel Tower", "croissant", "seine river")'),
	}),
	outputSchema: z.discriminatedUnion('status', [
		z.object({
			status: z.literal('success'),
			result: z.object({
				imageUrl: z.url(),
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
			const { title } = inputData

			const imageUrl = await getWikipediaImage(title)

			if (!imageUrl) {
				return {
					status: 'error' as const,
					result: [] as [],
					errorMessage: `No image found for Wikipedia article: ${title}`,
				}
			}

			return {
				status: 'success' as const,
				result: {
					imageUrl,
				},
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
