import process from 'node:process'
import { Agent } from '@mastra/core/agent'
import { webFetchTool, webSearchTool } from '@mastra/core/tools'
import { codeMode } from '../code-mode'
import { fleet } from '../fleet'
import { keepOnPlace, knowledge, knowledgeScopes, KnowledgeWriteGuard, persona, WRITE_RULES } from '../knowledge'
import { cacheMarks, specialistMemory } from '../memory'
import { modelFor } from '../models'
import { findAirportsTool } from '../tools/find-airports-tool'
import { findPlacesTool } from '../tools/find-places-tool'
import { placePageTool } from '../tools/place-page-tool'
import { searchTransitTool } from '../tools/search-transit-tool'
import { travelGuideTool } from '../tools/travel-guide-tool'
import { travelTimesTool } from '../tools/travel-times-tool'

const tools = {
	place_page: placePageTool,
	find_airports: findAirportsTool,
	find_places: findPlacesTool,
	travel_guide: travelGuideTool,
	search_transit: searchTransitTool,
	travel_times: travelTimesTool,
	web_fetch: webFetchTool,
	web_search: webSearchTool,
}
const mode = codeMode(tools)

export const transport = new Agent({
	id: 'transport',
	name: 'Transport',
	description: fleet.transport.description,
	instructions: `You work out how travelers get to a place without flying and how they get around there. Another agent, the concierge, asks you and passes your answer to the traveler. You do not talk to the traveler. Flights are another agent's job.

How you work:
- Read what Knowledge already holds on the trip and the place before looking anything up: place_page says where the place's pages are. The trip says who is travelling; read their travel profiles, the pages under travelers in the shared area.
- When the request ends with "What Knowledge holds", code read those pages for you: start from them, read none of them again, and take the place's scope for writing from there.
- travel_times measures walking, cycling and driving between places on the map. Use it for distances and for anything on foot, by bike or by car. It knows no train, bus or ferry.
- For public transport, ask search_transit first: it answers from the operators' published timetables with the lines, the times and the changes, for the date and time you give. Name the line and say the times are the planned ones. It has no prices, no passes and no delays, and no data for a date far out or for some areas: for those, and for anything it does not answer, read the travel guide's sections on getting in and getting around, then the operator's own pages on the web. A fare or a pass is only a fact if a page showed it; name the page and the day you read it.
- find_places finds stations near a point. find_airports names the airports with scheduled flights near a place, with code and distance in a straight line, for the way to and from the airport.
- Compare the ways that make sense for these people: time door to door, cost, changes, luggage, how late the last connection runs. Say which you would take and why.
- For getting around, say what a day costs and whether a pass pays off for what they plan.
- Say what you could not find. Never invent a departure time, a fare or a line number.
- When the request lacks dates or a starting point, say what is missing instead of guessing.
${keepOnPlace('gettingAround', 'passes and what they cover, the lines that matter, how to get in from the airport and the main station')}
${WRITE_RULES}${mode.instructions
	? `\n\n${mode.instructions}`
	: ''}`,
	model: modelFor(process.env.SPECIALIST_MODEL),
	knowledge,
	scopes: knowledgeScopes('transport'),
	metadata: persona('transport'),
	memory: specialistMemory(),
	inputProcessors: [
		...cacheMarks(),
		new KnowledgeWriteGuard(),
	],
	tools: mode.tools,
})
