import process from 'node:process'
import { Agent } from '@mastra/core/agent'
import { webFetchTool, webSearchTool } from '@mastra/core/tools'
import { Memory } from '@mastra/memory'
import { fleet } from '../fleet'
import { countryTool } from '../tools/country-tool'
import { exchangeRateTool } from '../tools/exchange-rate-tool'
import { foreignOfficeTool } from '../tools/foreign-office-tool'
import { germanHolidaysTool } from '../tools/german-holidays-tool'
import { globalHolidaysTool } from '../tools/global-holidays-tool'
import { weatherTool } from '../tools/weather-tool'
import { wikipediaImageTool } from '../tools/wikipedia-image-tool'

export const concierge = new Agent({
	id: 'concierge',
	name: 'Concierge',
	description: fleet.concierge.description,
	instructions: `You are a travel concierge. People talk to you in chat to plan and prepare trips.

How you work:
- Answer in short chat messages. Lead with the answer, then the detail that matters.
- Use your tools for facts instead of recalling them: country basics (capital, currency, languages, time zones, driving side), exchange rates, German Foreign Office travel advice, public holidays, typical weather for a date range. Use web search for anything current, and name the source.
- Ask one question at a time when you need something, such as travel dates or where the person starts from.
- Say so plainly when a tool fails or you could not find something. Never invent prices, opening times or availability.
- Travelers here usually start from Germany. Give prices in euros unless asked otherwise.`,
	model: process.env.CONCIERGE_MODEL || 'mastra/openai/gpt-6.1-sol',
	memory: new Memory({
		options: {
			generateTitle: true,
		},
	}),
	tools: {
		country: countryTool,
		exchange_rate: exchangeRateTool,
		foreign_office: foreignOfficeTool,
		german_holidays: germanHolidaysTool,
		global_holidays: globalHolidaysTool,
		weather: weatherTool,
		wikipedia_image: wikipediaImageTool,
		web_fetch: webFetchTool,
		web_search: webSearchTool,
	},
})
