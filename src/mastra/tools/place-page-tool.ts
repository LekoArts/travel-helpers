import { createTool } from '@mastra/core/tools'
import { z } from 'zod'
import { explain } from '../../lib/travel/errors'
import { findLocation } from '../../lib/travel/places'
import { placeScope } from '../fleet'
import { knowledge, orgId, PLACE_HEADINGS, placePageKey } from '../knowledge'

/** Where a place's pages are: the scope of its town or city, and the page for each heading. */
export async function placePages(place: string, org: string) {
	const found = await findLocation(place)
	if (!found)
		return { status: 'error' as const, errorMessage: `Could not find "${place}" on the map.` }
	const city = found.city ?? found.name
	const scope = placeScope(org, city, found.countryCode)
	if (!scope)
		return { status: 'error' as const, errorMessage: `Could not tell which town or city "${place}" is in.` }
	return {
		status: 'success' as const,
		result: {
			place: `${city}, ${found.countryCode}`,
			scope,
			pages: Object.fromEntries(Object.values(PLACE_HEADINGS).map(heading => [heading, `${scope}#${placePageKey(heading)}`])),
		},
	}
}

export const placePageTool = createTool({
	id: 'place-page-tool',
	description: 'Where a place\'s pages are in Knowledge: the scope of its town or city, and the page for each heading. They hold what stays true about the place across trips. Read them with the Knowledge tools; a page that is missing has not been written yet.',
	inputSchema: z.object({
		place: z.string().min(1).max(200).describe('The town or city with its country, such as "Lisbon, Portugal". A street or a sight is taken to the town it is in.'),
	}),
	execute: async ({ place }) => {
		if (!knowledge || !orgId)
			return { status: 'error' as const, errorMessage: 'Knowledge is not set up.' }
		try {
			return await placePages(place, orgId)
		}
		catch (error) {
			return {
				status: 'error' as const,
				errorMessage: explain(error),
			}
		}
	},
})
