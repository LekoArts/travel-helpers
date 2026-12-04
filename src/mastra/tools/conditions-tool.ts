import { createTool } from '@mastra/core/tools'
import { z } from 'zod'
import { LookupError } from '../../lib/cache'
import { airQuality, elevation, seaConditions } from '../../lib/travel/conditions'
import { explain } from '../../lib/travel/errors'
import { findLocation } from '../../lib/travel/places'
import { judgeAir } from '../../lib/travel/suitability'

/** One part's answer, or why it has none: a part that fails does not take the others with it. */
async function part<T>(lookup: Promise<T>, inland?: string): Promise<T | { available: false, reason: string }> {
	try {
		return await lookup
	}
	catch (error) {
		return {
			available: false,
			reason: inland && error instanceof LookupError && error.kind === 'unsupported-region'
				? inland
				: explain(error),
		}
	}
}

export const conditionsTool = createTool({
	id: 'conditions-tool',
	description: 'The air, the sea and the height of a place on a day. Air: the European air quality index of the worst hour with its band (good to extremely poor), fine dust (PM2.5) and the highest UV index, with a flag when the air is poor or the UV very high. Sea: the highest waves and the water temperature in open water near the place, not at its beach; inland it says there is no sea. Height: metres above sea level. Air reaches a few days ahead and the sea about a week; for a later day they say so. It is a model, not a measurement at the spot, and it says nothing about whether swimming or a trail is safe.',
	inputSchema: z.object({
		location: z.string().optional().describe('Place name with its country, for example "Cascais, Portugal". Leave out when you give coordinates.'),
		lat: z.number().min(-90).max(90).optional(),
		lon: z.number().min(-180).max(180).optional(),
		date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD').describe('The day at the place'),
	}),
	execute: async ({ location, lat, lon, date }) => {
		try {
			let point = lat !== undefined && lon !== undefined
				? { lat, lon }
				: undefined
			let place: string | undefined
			if (!point) {
				if (!location)
					return { status: 'error' as const, errorMessage: 'Give a place name, or both lat and lon.' }
				const found = await findLocation(location)
				if (!found)
					return { status: 'error' as const, errorMessage: `Could not find "${location}" on the map` }
				point = { lat: found.lat, lon: found.lon }
				place = found.address
			}
			const [air, sea, height] = await Promise.all([
				part(airQuality({ ...point, date })),
				part(seaConditions({ ...point, date }), 'No sea near this place.'),
				part(elevation(point)),
			])
			return {
				status: 'success' as const,
				result: {
					...(place && { place }),
					date,
					air: air.available
						? {
								...air,
								flags: judgeAir(air),
							}
						: air,
					sea,
					height,
				},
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
