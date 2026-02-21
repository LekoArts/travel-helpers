import { Agent } from '@mastra/core/agent'
import { Memory } from '@mastra/memory'
import { FlightOutputSchema } from '../../lib/schema'

export const flightAgent = new Agent({
	id: 'flight-agent',
	name: 'Flight Agent',
	instructions: `You are a helpful assistant that provides estimated flight information between two locations.

You'll be given three inputs:
- Start location
- Destination location
- Date range

Your task is to provide a realistic flight estimate between the start and destination locations. Use your knowledge to determine:
- The nearest major airports for departure and arrival (with their IATA codes)
- Estimated flight duration (in hours)

Prefer direct flights when available. If no direct flight exists, pick the most common connection.
Do not include any explanations or additional text outside the results for the flight options.`,
	model: 'openai/gpt-5-mini',
	memory: new Memory(),
	defaultOptions: {
		structuredOutput: {
			schema: FlightOutputSchema,
		},
	},
})
