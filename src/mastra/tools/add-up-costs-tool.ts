import { createTool } from '@mastra/core/tools'
import { z } from 'zod'
import { getEuroRates } from '../../lib/travel/apis'
import { addUpAt, costSchema } from '../../lib/trips/costs'

export const addUpCostsTool = createTool({
	id: 'add-up-costs-tool',
	description: 'Add up what a trip costs. Converts every cost at today\'s rate and gives the total, per person, per day and per category, and how much of it rests on estimates. Always use this for sums and conversions instead of working them out yourself.',
	inputSchema: z.object({
		costs: z.array(costSchema).min(1).max(100),
		currency: z.string().length(3).describe('The currency for the sums, for example "EUR"'),
		travelers: z.number().int().positive(),
		days: z.number().int().positive().describe('How many days the trip lasts'),
	}),
	execute: async ({ costs, currency, travelers, days }) => {
		try {
			// One set of rates for the whole sum. A currency without a rate is left out, and the sum says so.
			return {
				status: 'success' as const,
				result: addUpAt(costs, { currency, travelers, days }, await getEuroRates()),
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
