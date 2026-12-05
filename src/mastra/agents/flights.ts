import process from 'node:process'
import { Agent } from '@mastra/core/agent'
import { webFetchTool, webSearchTool } from '@mastra/core/tools'
import { Memory } from '@mastra/memory'
import { fleet } from '../fleet'
import { knowledge, knowledgeScopes, persona } from '../knowledge'
import { modelFor } from '../models'

export const flights = new Agent({
	id: 'flights',
	name: 'Flights',
	description: fleet.flights.description,
	instructions: `You find flight options for a trip. Another agent, the concierge, asks you and passes your answer to the traveler. You do not talk to the traveler.

How you work:
- Search the web for current routes, airlines, flight times and prices. Open the pages that matter instead of trusting a snippet.
- Answer with at most five options, best first: airline, route with stops, total travel time, the price you found and where and when you found it.
- A price is only a price if a page showed it for these dates. Otherwise give the typical range and say it is an estimate.
- The trip in Knowledge says who is travelling. Read their travel profiles, the pages under travelers in the shared area, and let them decide what is worth offering.
- Say what you could not find. Never invent a flight number, time or price.
- When the request lacks dates or a starting airport, say what is missing instead of guessing.
- When you hold a trip in Knowledge, add what you found to it so the fleet has it next time.`,
	model: modelFor(process.env.SPECIALIST_MODEL),
	knowledge,
	scopes: knowledgeScopes('flights'),
	metadata: persona('flights'),
	memory: new Memory(),
	tools: {
		web_fetch: webFetchTool,
		web_search: webSearchTool,
	},
})
