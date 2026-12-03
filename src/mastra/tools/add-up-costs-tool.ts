import { createTool } from '@mastra/core/tools'
import { z } from 'zod'
import { getExchangeRateToEuro } from '../../lib/travel/apis'
import { addUp, costSchema } from '../../lib/trips/costs'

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
			const codes = [
				...new Set([
					currency,
					...costs.map(cost => cost.currency),
				].map(code => code.toUpperCase())),
			].filter(code => code !== 'EUR')
			const unitsPerEuro = Object.fromEntries(await Promise.all(codes.map(async code => [code, await getExchangeRateToEuro(code)] as const)))
			return {
				status: 'success' as const,
				result: {
					...addUp(costs, {
						currency,
						travelers,
						days,
						unitsPerEuro,
					}),
					unitsPerEuro,
					ratesFrom: new Date().toISOString().slice(0, 10),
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
