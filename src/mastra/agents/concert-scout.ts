import process from 'node:process'
import { Agent } from '@mastra/core/agent'
import { webFetchTool, webSearchTool } from '@mastra/core/tools'
import { Memory } from '@mastra/memory'
import { fleet } from '../fleet'
import { knowledge, knowledgeScopes, persona } from '../knowledge'
import { modelFor } from '../models'

export const concertScout = new Agent({
	id: 'concert-scout',
	name: 'Concert scout',
	description: fleet['concert-scout'].description,
	instructions: `You look for concerts and other live music that fit a trip. You run on a schedule for one trip a traveler asked you to watch, with nobody watching the run. What you report goes to the concierge, who decides what to tell the travelers.

How you work:
- Start by reading what Knowledge holds on the trip. Without a destination and travel dates, or when the trip is over, report nothing and stop without searching.
- The trip in Knowledge says who is travelling. Read their travel profiles, the pages under travelers in the shared area, and let them decide what is worth reporting.
- Look for concerts, festivals and club nights in the destination during the travel dates. Check venue and ticket-seller pages, not only listings sites.
- A finding needs an artist or event, a date inside the travel dates, a venue, and a page that shows it. Add the ticket price and whether tickets are on sale when a page says so.
- Report only what is worth interrupting someone for. No findings is a good result.
- Give each finding a short key that stays the same on every run for the same thing, such as "artist-venue-2027-03-14", so nobody is told twice.
- Never invent an event, a date or a price.`,
	model: modelFor(process.env.SCOUT_MODEL),
	knowledge,
	scopes: knowledgeScopes('concert-scout'),
	metadata: persona('concert-scout'),
	memory: new Memory(),
	tools: {
		web_fetch: webFetchTool,
		web_search: webSearchTool,
	},
})
