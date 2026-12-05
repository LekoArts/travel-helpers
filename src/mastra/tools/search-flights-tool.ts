import { createTool } from '@mastra/core/tools'
import { z } from 'zod'
import { explain } from '../../lib/travel/errors'
import { searchFlights } from '../../lib/travel/flights'

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD')

export const searchFlightsTool = createTool({
	id: 'search-flights-tool',
	description: 'Flights between two places on given days from Kiwi.com, cheapest first: price for all travelers together, departure and arrival on each airport\'s own clock, stops, airline and flight numbers, bags included for all travelers together, and a link to book on Kiwi.com. Every offer carries "seen", which names Kiwi.com and when the price was read: give it with the price. A fare can change or go before it is booked, so it is a price seen, never one held. Kiwi combines airlines that do not sell together; a connection on separate tickets is the traveler\'s risk. An empty answer means Kiwi found nothing for those days, not that nothing flies.',
	inputSchema: z.object({
		from: z.string().min(2).max(100).describe('IATA code, city or airport, such as BER or "Berlin". find_airports gives the codes.'),
		to: z.string().min(2).max(100).describe('IATA code, city or airport'),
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
