import type { Point } from '../../lib/travel/places'
import { createTool } from '@mastra/core/tools'
import { z } from 'zod'
import { LookupError } from '../../lib/cache'
import { explain } from '../../lib/travel/errors'
import { findLocation } from '../../lib/travel/places'
import { findConnections } from '../../lib/travel/transit'

const place = z.object({
	name: z.string().describe('Name or address, with the city and country, for example "Berlin Hauptbahnhof, Germany" or "Torre de Belém, Lisboa, Portugal"'),
	lat: z.number().min(-90).max(90).optional().describe('Give the position when you have it from find_places'),
	lon: z.number().min(-180).max(180).optional(),
})

async function locate({ name, lat, lon }: z.infer<typeof place>): Promise<(Point & { timezone?: string, address?: string }) | undefined> {
	return lat !== undefined && lon !== undefined
		? { lat, lon }
		: findLocation(name)
}
/** Where an end was put on the map, so a name the map took for another place shows. */
const put = (end: Point & { address?: string }): string => end.address ?? `${end.lat}, ${end.lon}`

export const searchTransitTool = createTool({
	id: 'search-transit-tool',
	description: 'Public transport connections between two places from the operators\' published timetables: train, metro, tram, bus, ferry, with the walk to and from the stops. Up to three, each with its lines, times on the local clock and changes. These are planned times: no delays, no cancellations, no prices and no seats. Timetables are published a few weeks to months ahead, so a date further out, or an area no operator publishes for, gets no connection as the answer: then say so and look at the operator\'s own page. The kind of vehicle is what the operator\'s data says and is sometimes wrong: buses in South Korea come labelled as trams. Name a line by its number and its stops, and the vehicle only where the line\'s name makes it plain. The answer says where it put each end on the map; check that it is the place you meant.',
	inputSchema: z.object({
		from: place,
		to: place,
		date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD').describe('The day at the place where the way starts'),
		time: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/, 'Use 24-hour HH:MM').describe('On the clock of the place where the way starts'),
		arriveBy: z.boolean().optional().describe('True when the time is the latest to get there. Otherwise it is the earliest to leave.'),
	}),
	execute: async ({ from, to, date, time, arriveBy }) => {
		let ends = ''
		try {
			const [start, end] = await Promise.all([
				locate(from),
				locate(to),
			])
			if (!start || !end) {
				const missing = [from, to].filter((_, i) => ![start, end][i]).map(({ name }) => name)
				return { status: 'error' as const, errorMessage: `Could not find on the map: ${missing.join(', ')}` }
			}
			ends = ` Looked from "${put(start)}" to "${put(end)}".`
			return {
				status: 'success' as const,
				result: {
					from: {
						name: from.name,
						at: put(start),
					},
					to: {
						name: to.name,
						at: put(end),
					},
					...await findConnections({
						from: { lat: start.lat, lon: start.lon },
						to: { lat: end.lat, lon: end.lon },
						at: `${date}T${time}`,
						arriveBy,
						timezone: start.timezone || undefined,
					}),
				},
			}
		}
		catch (error) {
			return {
				status: 'error' as const,
				// No connection or no timetable is said as it is, with where the ends were put: a wrong place on the map looks the same.
				errorMessage: error instanceof LookupError && error.kind === 'unsupported-region' && error.provider === 'transitous'
					? `${error.message}${ends}`
					: explain(error),
			}
		}
	},
})
