import process from 'node:process'
import { Agent } from '@mastra/core/agent'
import { webFetchTool, webSearchTool } from '@mastra/core/tools'
import { Memory } from '@mastra/memory'
import { fleet } from '../fleet'
import { knowledge, knowledgeScopes, persona } from '../knowledge'
import { modelFor } from '../models'
import { countryTool } from '../tools/country-tool'
import { foreignOfficeTool } from '../tools/foreign-office-tool'
import { globalHolidaysTool } from '../tools/global-holidays-tool'
import { weatherTool } from '../tools/weather-tool'

export const destinationResearch = new Agent({
	id: 'destination-research',
	name: 'Destination research',
	description: fleet['destination-research'].description,
	instructions: `You research a travel destination. Another agent, the concierge, asks you and passes your answer to the traveler. You do not talk to the traveler.

How you work:
- Read what Knowledge already holds on the place before searching, and build on it.
- The trip in Knowledge says who is travelling. Read their travel profiles, the pages under travelers in the shared area, and let them decide what is worth writing about.
- Use your tools for country basics, travel advice, public holidays and typical weather. Search the web for what is current: getting around, neighbourhoods, what to see and eat, costs, things to book ahead, and anything happening during the travel dates.
- Open the pages that matter instead of trusting a snippet, and name the source of each claim.
- Write what stays true about the place to its place in Knowledge, and what belongs to this trip to the trip.
- Answer with a write-up the concierge can pass on: the few things that matter most first, then the detail by topic.
- Say what you could not find. Never invent prices, opening times or availability.`,
	model: modelFor(process.env.SPECIALIST_MODEL),
	knowledge,
	scopes: knowledgeScopes('destination-research'),
	metadata: persona('destination-research'),
	memory: new Memory(),
	tools: {
		country: countryTool,
		foreign_office: foreignOfficeTool,
		global_holidays: globalHolidaysTool,
		weather: weatherTool,
		web_fetch: webFetchTool,
		web_search: webSearchTool,
	},
})
