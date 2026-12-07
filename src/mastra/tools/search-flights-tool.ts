import { createTool } from '@mastra/core/tools'
import { z } from 'zod'
import { explain } from '../../lib/travel/errors'
import { searchFlights } from '../../lib/travel/flights'

const iata = z.string().regex(/^[A-Z]{3}(?:,[A-Z]{3}){0,6}$/i, 'Use IATA airport codes, such as BER or BER,HAM')
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD')

export const searchFlightsTool = createTool({
	id: 'search-flights-tool',
	description: 'Flights between two airports on given days from Google Flights (through SerpApi), cheapest first: price for all travelers together, departure and arrival of the flight out on each airport\'s own clock, stops, airline and flight numbers. It holds no booking link. Every offer carries "seen", which names Google Flights and when the price was read: give it with the price. A fare can change or go before it is booked, so it is a price seen, never one held. For a return trip the price is the whole round trip and "roundTrip" says so; the way back is chosen on Google Flights. An empty answer means Google found nothing for those days, not that nothing flies. When it says it is not set up, search the web.',
	inputSchema: z.object({
		from: iata.describe('IATA code of the airport, such as BER; several joined by commas, such as "BER,HAM". find_airports gives the codes.'),
		to: iata.describe('IATA code of the airport, or several joined by commas'),
		departs: day.describe('Day of the flight out'),
		returns: day.optional().describe('Day of the flight back. Leave out for one way.'),
		adults: z.number().int().min(1).max(9).default(1),
		currency: z.string().regex(/^[A-Z]{3}$/i).default('EUR'),
	}),
	execute: async ({ from, to, departs, returns, adults, currency }) => {
		if (returns && returns < departs)
			return { status: 'error' as const, errorMessage: 'The flight back is before the flight out.' }
		try {
			return {
				status: 'success' as const,
				result: await searchFlights({
					from,
					to,
					departs,
					returns,
					adults,
					currency,
				}),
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
