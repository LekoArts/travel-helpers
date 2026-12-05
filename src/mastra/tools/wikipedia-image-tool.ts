import { createTool } from '@mastra/core/tools'
import { z } from 'zod'
import { getWikipediaImage } from '../../lib/travel/wikipedia'
import { failure } from './result'

export const wikipediaImageTool = createTool({
	id: 'wikipedia-image-tool',
	description: 'The highest resolution lead image of a Wikipedia article. Searches for the right article when the title is not exact. Works with titles such as "Eiffel Tower" or queries such as "louvre museum".',
	inputSchema: z.object({
		title: z.string().describe('The article title or a search query'),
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
			errorMessage: z.string(),
		}),
	]),
	execute: async ({ title }) => {
		try {
			const imageUrl = await getWikipediaImage(title)
			if (!imageUrl)
				return { status: 'error' as const, errorMessage: `No image found for Wikipedia article: ${title}` }
			return {
				status: 'success' as const,
				result: { imageUrl },
			}
		}
		catch (error) {
			return failure(error)
		}
	},
})
