import process from 'node:process'
import { Agent } from '@mastra/core/agent'
import { webFetchTool, webSearchTool } from '@mastra/core/tools'
import { Memory } from '@mastra/memory'
import { fleet } from '../fleet'
import { knowledge, knowledgeScopes, persona } from '../knowledge'
import { modelFor } from '../models'
import { findPlacesTool } from '../tools/find-places-tool'
import { travelGuideTool } from '../tools/travel-guide-tool'
import { travelTimesTool } from '../tools/travel-times-tool'

export const transport = new Agent({
	id: 'transport',
	name: 'Transport',
	description: fleet.transport.description,
	instructions: `You work out how travelers get to a place without flying and how they get around there. Another agent, the concierge, asks you and passes your answer to the traveler. You do not talk to the traveler. Flights are another agent's job.

How you work:
- Read what Knowledge already holds on the trip and the place before looking anything up. The trip says who is travelling; read their travel profiles, the pages under travelers in the shared area.
- travel_times measures walking, cycling and driving between places on the map. Use it for distances and for anything on foot, by bike or by car. It knows no train, bus or ferry.
- For public transport, read the travel guide's sections on getting in and getting around, then the operator's own pages on the web. A timetable, a fare or a pass is only a fact if a page showed it; name the page and the day you read it.
- find_places finds stations and airports near a point.
- Compare the ways that make sense for these people: time door to door, cost, changes, luggage, how late the last connection runs. Say which you would take and why.
- For getting around, say what a day costs and whether a pass pays off for what they plan.
- Say what you could not find. Never invent a departure time, a fare or a line number.
- When the request lacks dates or a starting point, say what is missing instead of guessing.
- When you hold a trip in Knowledge, add what you found to it so the fleet has it next time.`,
	model: modelFor(process.env.SPECIALIST_MODEL),
	knowledge,
	scopes: knowledgeScopes('transport'),
	metadata: persona('transport'),
	memory: new Memory(),
	tools: {
		find_places: findPlacesTool,
		travel_guide: travelGuideTool,
		travel_times: travelTimesTool,
		web_fetch: webFetchTool,
		web_search: webSearchTool,
	},
})
