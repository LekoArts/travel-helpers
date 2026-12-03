import { createTool } from '@mastra/core/tools'
import { z } from 'zod'
import { getGuide } from '../../lib/travel/guide'

/** A guide to a big city runs to 60,000 characters. One section is enough to work with. */
const SECTION_LENGTH = 6000

export const travelGuideTool = createTool({
	id: 'travel-guide-tool',
	description: 'The Wikivoyage travel guide to a city, region or country: districts, getting in and around, what to see and do, eating, sleeping, staying safe. Written by travelers and not always current, so check prices and opening times elsewhere. Call it without a section to see which sections the guide has, then ask for the ones you need.',
	inputSchema: z.object({
		place: z.string().describe('The name as Wikivoyage has it, for example "Munich", "Kyoto" or "Taiwan"'),
		section: z.string().optional().describe('A section heading from the list, for example "Get around" or "See"'),
	}),
	execute: async ({ place, section }) => {
		try {
			const guide = await getGuide(place)
			if (!guide)
				return { status: 'error' as const, errorMessage: `Wikivoyage has no guide called "${place}". Try the city's or region's usual English name.` }
			const { sections, ...about } = guide
			const headings = sections.map(s => s.heading)
			if (!section) {
				return {
					status: 'success' as const,
					result: {
						...about,
						intro: about.intro.slice(0, SECTION_LENGTH),
						sections: headings,
					},
				}
			}
			const found = sections.find(s => s.heading.toLowerCase() === section.trim().toLowerCase())
			if (!found)
				return { status: 'error' as const, errorMessage: `The guide to ${guide.title} has no section "${section}". It has: ${headings.join(', ')}` }
			return {
				status: 'success' as const,
				result: {
					title: guide.title,
					url: guide.url,
					section: found.heading,
					text: found.text.slice(0, SECTION_LENGTH),
					cutShort: found.text.length > SECTION_LENGTH,
					source: guide.source,
					retrievedAt: guide.retrievedAt,
				},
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
