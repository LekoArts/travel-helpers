import { openai } from '@ai-sdk/openai'
import { Agent } from '@mastra/core/agent'
import { Memory } from '@mastra/memory'
import { FlightOutputSchema } from '../../lib/schema'

export const flightAgent = new Agent({
	id: 'flight-agent',
	name: 'Flight Agent',
	instructions: `You are a helpful assistant that provides information about flights between two locations.

You'll be given three inputs:
- Start location
- Destination location
- Date range

Your task is to provide the best available flight option between the start and destination locations within the specified date ranges. Provide details such as airline name (common name, only give one short name, not full official name), departure and arrival times, departure & arrival airports (with their IATA codes), duration (in hours), and price (in Euros, just the number, no additional text). Prefer direct flights when available.
Do not include any explanations or additional text outside the results for the flight options.

Use the webSearch tool for the most up-to-date flight information to ensure accuracy.`,
	model: 'openai/gpt-5.2',
	tools: {
		webSearch: openai.tools.webSearch(),
	},
	memory: new Memory(),
	defaultOptions: {
		structuredOutput: {
			schema: FlightOutputSchema,
		},
	},
})
