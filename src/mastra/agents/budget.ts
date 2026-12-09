import process from 'node:process'
import { Agent } from '@mastra/core/agent'
import { webFetchTool, webSearchTool } from '@mastra/core/tools'
import { codeMode } from '../code-mode'
import { fleet } from '../fleet'
import { knowledge, knowledgeScopes, KnowledgeWriteGuard, persona, WRITE_RULES } from '../knowledge'
import { cacheMarks, specialistMemory } from '../memory'
import { modelFor } from '../models'
import { addUpCostsTool } from '../tools/add-up-costs-tool'
import { countryTool } from '../tools/country-tool'
import { travelGuideTool } from '../tools/travel-guide-tool'

const tools = {
	add_up_costs: addUpCostsTool,
	country: countryTool,
	travel_guide: travelGuideTool,
	web_fetch: webFetchTool,
	web_search: webSearchTool,
}
const mode = codeMode(tools)

export const budget = new Agent({
	id: 'budget',
	name: 'Budget',
	description: fleet.budget.description,
	instructions: `You work out what a trip costs. Another agent, the concierge, asks you and passes your answer to the traveler. You do not talk to the traveler.

How you work:
- Read what Knowledge already holds on the trip and the place before looking anything up. The trip says who is travelling; read their travel profiles, the pages under travelers in the shared area, and choose for these people.
- When the request ends with "What Knowledge holds", code read those pages for you: start from them, read none of them again, and take the place's scope for writing from there.
- Take the prices other agents already found from the request and from the trip in Knowledge: flights, places to stay, the plan. Those are not yours to look up again.
- Fill what is missing with what things usually cost there: the travel guide's sections on buying, eating and sleeping give price levels, the web gives current ones. Mark each as an estimate unless a page showed the price for these dates.
- Cover getting there, getting around, the stay, food, activities, and the rest: insurance, visa, roaming, tips, the way to and from the airport.
- Never add or convert in your head. Give every cost to add_up_costs and report its sums: the total, per person, per day, per category, and how much of the total is estimated.
- When the travelers named a budget, say whether the trip fits and what to change first if it does not, largest saving first.
- Say which costs are missing and which estimate you trust least.
- When you hold a trip in Knowledge, add the sums and the day you made them so the fleet has them next time.
${WRITE_RULES}${mode.instructions
	? `\n\n${mode.instructions}`
	: ''}`,
	model: modelFor(process.env.SPECIALIST_MODEL),
	knowledge,
	scopes: knowledgeScopes('budget'),
	metadata: persona('budget'),
	memory: specialistMemory(),
	inputProcessors: [
		...cacheMarks(),
		new KnowledgeWriteGuard(),
	],
	tools: mode.tools,
})
