import type { Point } from '../../lib/travel/places'
import { createTool } from '@mastra/core/tools'
import { z } from 'zod'
import { LookupError } from '../../lib/cache'
import { explain } from '../../lib/travel/errors'
import { inKorea, kakaoRoutes, kakaoSetUp } from '../../lib/travel/kakao'
import { findLocation } from '../../lib/travel/places'
import { findConnections, NO_CONNECTION, stationNear } from '../../lib/travel/transit'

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

type End = Point & { timezone?: string, address?: string }
/**
 * An end moved to the nearest train or metro station, when there is one and
 * the end is not at it already. The map puts an airport on its airfield or on
 * a hotel that has its name, where no stop is in reach on foot.
 */
async function atStation(end: End): Promise<End | undefined> {
	const station = await stationNear(end).catch(() => undefined)
	return station && station.km >= 0.2
		? {
				lat: station.lat,
				lon: station.lon,
				timezone: end.timezone,
				address: `the station "${station.name}", ${station.km} km from ${put(end)}; the times are to and from the station, the way between it and the place comes on top`,
			}
		: undefined
}

export const searchTransitTool = createTool({
	id: 'search-transit-tool',
	description: 'Public transport connections between two places from the operators\' published timetables: train, metro, tram, bus, ferry, with the walk to and from the stops. Up to three, each with its lines, times on the local clock and changes. These are planned times: no delays, no cancellations, no prices and no seats. Timetables are published a few weeks to months ahead. For a date further out the answer holds the same weekday this week, with `notYetPublished` and `timetableOf` naming that date: say the day\'s timetable is not out yet and these are this week\'s times as a guide. That is the guide for the whole day: do not ask again for other dates or other hours of the same way to find one. An area no operator publishes for gets no connection: then say so and look at the operator\'s own page. Operators publish for different spans, so weeks ahead some lines can be missing while others are there; when the day asked for takes much longer than the same weekday this week, the answer holds this week\'s connections and `timetableOf` names their date: say they are this week\'s times, a guide to the day, not its timetable. The kind of vehicle is what the operator\'s data says and is sometimes wrong: buses in South Korea come labelled as trams. Name a line by its number and its stops, and the vehicle only where the line\'s name makes it plain. The answer says where it put each end on the map; check that it is the place you meant. A name can land beside the place: an airport on its airfield or on a hotel named after it. When nothing goes from where an end was put, the search is run once more from the nearest train or metro station within 3 km, and the answer names that station. In South Korea, when Kakao Map is set up and no timetable has a connection, the answer holds Kakao Map\'s routes in place of connections: lines, minutes, changes and the fare in won, for no date and no time, with a link to the departures. For an airport or a big station, name the terminal or the station itself ("Incheon International Airport Terminal 1 Station, South Korea") or give its position.',
	inputSchema: z.object({
		from: place,
		to: place,
		date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD').describe('The day at the place where the way starts'),
		time: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/, 'Use 24-hour HH:MM').describe('On the clock of the place where the way starts'),
		arriveBy: z.boolean().optional().describe('True when the time is the latest to get there. Otherwise it is the earliest to leave.'),
	}),
	execute: async ({ from, to, date, time, arriveBy }) => {
		let ends = ''
		let korea: { from: End, to: End } | undefined
		try {
			const [start, end] = await Promise.all([
				locate(from),
				locate(to),
			])
			if (!start || !end) {
				const missing = [from, to].filter((_, i) => ![start, end][i]).map(({ name }) => name)
				return { status: 'error' as const, errorMessage: `Could not find on the map: ${missing.join(', ')}` }
			}
			if (kakaoSetUp() && inKorea(start) && inKorea(end))
				korea = { from: start, to: end }
			const look = async (first: End, last: End) => {
				ends = ` Looked from "${put(first)}" to "${put(last)}".`
				return {
					status: 'success' as const,
					result: {
						from: {
							name: from.name,
							at: put(first),
						},
						to: {
							name: to.name,
							at: put(last),
						},
						...await findConnections({
							from: { lat: first.lat, lon: first.lon },
							to: { lat: last.lat, lon: last.lon },
							at: `${date}T${time}`,
							arriveBy,
							timezone: start.timezone || undefined,
						}),
					},
				}
			}
			try {
				return await look(start, end)
			}
			catch (error) {
				if (!(error instanceof LookupError && error.message === NO_CONNECTION))
					throw error
				// Once more from the stations next to the ends, and the answer says that it did.
				const [first, last] = await Promise.all([
					atStation(start),
					atStation(end),
				])
				if (!first && !last)
					throw error
				return await look(first ?? start, last ?? end)
			}
		}
		catch (error) {
			const noTimetable = error instanceof LookupError && error.kind === 'unsupported-region' && error.provider === 'transitous'
				? error.message
				: undefined
			// In South Korea Kakao Map knows the routes where no timetable has a connection. Routes, not departures.
			const routes = noTimetable && korea
				? await kakaoRoutes(korea).catch(() => undefined)
				: undefined
			if (routes && korea) {
				return {
					status: 'success' as const,
					result: {
						from: {
							name: from.name,
							at: put(korea.from),
						},
						to: {
							name: to.name,
							at: put(korea.to),
						},
						timetable: `${noTimetable} What follows are Kakao Map's routes for this way: which lines, how long, what it costs. They are for no date and no time: say that the departures are on the link.`,
						...routes,
					},
				}
			}
			return {
				status: 'error' as const,
				// No connection or no timetable is said as it is, with where the ends were put: a wrong place on the map looks the same.
				errorMessage: noTimetable
					? `${noTimetable}${ends}`
					: explain(error),
			}
		}
	},
})
