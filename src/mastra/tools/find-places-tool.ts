import type { PlaceKind } from '../../lib/travel/places'
import { createTool } from '@mastra/core/tools'
import { z } from 'zod'
import { findLocation, findPlaces, PLACE_KINDS } from '../../lib/travel/places'

const kinds = Object.keys(PLACE_KINDS) as [PlaceKind, ...PlaceKind[]]

export const findPlacesTool = createTool({
	id: 'find-places-tool',
	description: 'Places from the map around a spot: sights, viewpoints, museums, nature, restaurants, cafes, bars, markets, lodging, stations and more, each with its position. Nearest first, not best first: use it to see what is around a spot and where exactly, and a guide or the web for what is worth the time. From OpenStreetMap, so it knows where things are, not how good they are: no ratings, no prices, no availability. Opening hours and wheelchair access are there only where someone mapped them; missing means unknown.',
	inputSchema: z.object({
		near: z.string().describe('A place name or address to search around, for example "Shibuya, Tokyo" or "Marienplatz, Munich"'),
		kinds: z.array(z.enum(kinds)).min(1),
		radiusKm: z.number().min(0.1).max(20).default(2),
		limit: z.number().int().min(1).max(40).default(15),
	}),
	execute: async ({ near, kinds, radiusKm, limit }) => {
		try {
			const around = await findLocation(near)
			if (!around)
				return { status: 'error' as const, errorMessage: `Could not find "${near}" on the map` }
			return {
				status: 'success' as const,
				result: {
					around,
					places: await findPlaces({
						around,
						kinds,
						radiusM: radiusKm * 1000,
						limit,
					}),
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
