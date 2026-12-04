import { createTool } from '@mastra/core/tools'
import { z } from 'zod'
import { explain } from '../../lib/travel/errors'
import { placeDetails } from '../../lib/travel/place-details'

export const placeDetailsTool = createTool({
	id: 'place-details-tool',
	description: 'What Google says about one named place: its rating from one to five with how many people rated it, its opening hours by weekday, its website and its Google Maps link, with the day it was read. Only works when Google is set up for this fleet, and every call costs a request out of a small monthly allowance: ask only for a place you are about to recommend. A place without a rating has not been rated, which says nothing about how good it is.',
	inputSchema: z.object({
		name: z.string().min(1).describe('The place with its city, for example "Cervejaria Ramiro, Lisbon"'),
		lat: z.number().min(-90).max(90).optional().describe('Where the place is, from find_places. Give it with lon so a place of the same name elsewhere is not taken for it'),
		lon: z.number().min(-180).max(180).optional(),
	}),
	execute: async ({ name, lat, lon }) => {
		try {
			const found = await placeDetails({
				name,
				...(lat !== undefined && lon !== undefined && {
					near: { lat, lon },
				}),
			})
			return found
				? { status: 'success' as const, result: found }
				: { status: 'error' as const, errorMessage: `Google does not know "${name}".` }
		}
		catch (error) {
			return {
				status: 'error' as const,
				errorMessage: explain(error),
			}
		}
	},
})
