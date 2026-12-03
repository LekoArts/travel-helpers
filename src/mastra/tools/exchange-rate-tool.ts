import { createTool } from '@mastra/core/tools'
import { z } from 'zod'
import { getExchangeRateToEuro } from '../../lib/travel/apis'

export const exchangeRateTool = createTool({
	id: 'exchange-rate-tool',
	description: 'Today\'s exchange rate for a currency: how many units of it one euro buys.',
	inputSchema: z.object({
		currencyCode: z.string().length(3).describe('ISO 4217 code, for example "JPY"'),
	}),
	execute: async ({ currencyCode }) => {
		try {
			return {
				status: 'success' as const,
				result: {
					currencyCode: currencyCode.toUpperCase(),
					unitsPerEuro: await getExchangeRateToEuro(currencyCode),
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
