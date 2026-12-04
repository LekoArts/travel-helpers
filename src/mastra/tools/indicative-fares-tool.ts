import { createTool } from '@mastra/core/tools'
import { z } from 'zod'
import { explain } from '../../lib/travel/errors'
import { indicativeFares } from '../../lib/travel/fares'

const code = z.string().regex(/^[A-Z]{3}$/i, 'Use a three-letter IATA code')

export const indicativeFaresTool = createTool({
	id: 'indicative-fares-tool',
	description: 'What flights between two cities cost in a month, cheapest first, in euros: the days, the number of changes and when the price was found. The prices are from a cache of what other people\'s searches found in the last two days. Every one is indicative: it shows what the route tends to cost, it is not an offer, it has no airline or times, and it may be gone. Never give one as a price that can be booked; give it as "seen at about" with the day it was found. Only works when Travelpayouts is set up for this fleet. An empty answer means nobody searched that route lately, not that nothing flies.',
	inputSchema: z.object({
		from: code.describe('IATA code of the city or airport of departure, such as BER. find_airports gives the codes.'),
		to: code.describe('IATA code of the city or airport of arrival'),
		month: z.string().regex(/^\d{4}-(?:0[1-9]|1[0-2])$/, 'Use YYYY-MM').describe('The month of departure'),
		oneWay: z.boolean().default(false).describe('True for one-way fares, false for return fares'),
	}),
	execute: async ({ from, to, month, oneWay }) => {
		try {
			return {
				status: 'success' as const,
				result: await indicativeFares({ from, to, month, oneWay }),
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
