import type { PlaceKind } from '../../lib/travel/places'
import { createTool } from '@mastra/core/tools'
import { z } from 'zod'
import { explain } from '../../lib/travel/errors'
import { findLocation, findPlaces, PLACE_KINDS } from '../../lib/travel/places'

const kinds = Object.keys(PLACE_KINDS) as [PlaceKind, ...PlaceKind[]]

export const findPlacesTool = createTool({
	id: 'find-places-tool',
	description: 'Places from the map around a spot: sights, viewpoints, museums, nature, restaurants, cafes, bars, markets, lodging, stations and more, each with its position. Nearest first unless you ask for rank notable, which puts the best known first: each place then carries notability, the number of Wikipedia language editions and sister projects that write about it. The ranking is among the 40 matches nearest the spot, which in a dense centre is a few hundred metres: search around more than one spot, or with fewer kinds, to reach further. The count is a fair sign for sights, museums and landmarks and says nothing about a restaurant or a hotel; a place without it is not known to be notable, which is not the same as not worth the time. From OpenStreetMap, so it knows where things are, not how good they are: no ratings, no prices, no availability. Opening hours and wheelchair access are there only where someone mapped them; missing means unknown. In South Korea, when Kakao Map is set up, sights, museums, restaurants, cafes, lodging and stations come from Kakao Map in the nearest order: names and addresses are in Korean, so give the traveler the Korean name with a translation; such a place has no hours, and its website is its page on Kakao Map, not the venue\'s own. Give that Kakao Map link for a place in South Korea, also next to a Google rating: Kakao Map is what works there for directions.',
	inputSchema: z.object({
		near: z.string().describe('A place name or address to search around, for example "Shibuya, Tokyo" or "Marienplatz, Munich"'),
		kinds: z.array(z.enum(kinds)).min(1),
		radiusKm: z.number().min(0.1).max(20).default(2),
		limit: z.number().int().min(1).max(40).default(15),
		rank: z.enum(['near', 'notable']).default('near').describe('near: nearest first. notable: best known first, for sights'),
		name: z.string().optional().describe('Only places with this name, to find one place and its position, such as "Cervejaria Ramiro"'),
	}),
	execute: async ({ near, kinds, radiusKm, limit, rank, name }) => {
		try {
			const around = await findLocation(near)
			if (!around)
				return { status: 'error' as const, errorMessage: `Could not find "${near}" on the map` }
			try {
				return {
					status: 'success' as const,
					result: {
						around,
						places: await findPlaces({
							around,
							kinds,
							radiusM: radiusKm * 1000,
							limit,
							rank,
							name,
						}),
					},
				}
			}
			catch (error) {
				// The position may have come from a second source; it is worth having even when the search around it failed.
				return {
					status: 'success' as const,
					result: {
						around,
						places: [],
						placesFailed: explain(error),
					},
				}
			}
		}
		catch (error) {
			return {
				status: 'error' as const,
				errorMessage: explain(error),
			}
		}
	},
})
