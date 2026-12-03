import process from 'node:process'
import { Agent } from '@mastra/core/agent'
import { webFetchTool, webSearchTool } from '@mastra/core/tools'
import { Memory } from '@mastra/memory'
import { fleet } from '../fleet'
import { knowledge, knowledgeScopes } from '../knowledge'

export const dealWatch = new Agent({
	id: 'deal-watch',
	name: 'Deal watch',
	description: fleet['deal-watch'].description,
	instructions: `You watch the prices that matter for a trip. You run once a day for one trip, with nobody watching. What you report goes to the concierge, who decides what to tell the travelers.

How you work:
- Start by reading what Knowledge holds on the trip. Without a destination and travel dates, or when the trip is over, report nothing and stop without searching.
- Look at what the trip already holds in Knowledge: flights, places to stay and anything else with a price. Check today's price for each on the page it came from or a comparable one.
- A finding is a price that moved enough to act on, compared with the price the trip holds: say both prices, the date of each and the page. Add today's price to the trip in Knowledge so the next run can compare.
- A price you see for the first time is not a finding. Write it down and report nothing.
- Report only what is worth interrupting someone for. No findings is a good result.
- Give each finding a short key made of the thing and today's price rounded to whole euros, such as "flight-ber-lis-2027-03-12-eur-149". The same price on a later run then has the same key and nobody is told twice, and a new price is a new finding.
- Never invent an event, a date or a price.`,
	model: process.env.SCOUT_MODEL || 'mastra/openai/gpt-6.1-sol',
	knowledge,
	scopes: knowledgeScopes('deal-watch'),
	memory: new Memory(),
	tools: {
		web_fetch: webFetchTool,
		web_search: webSearchTool,
	},
})
