import { Agent } from '@mastra/core/agent'
import { Memory } from '@mastra/memory'
import { HolidaysOutputSchema } from '../../lib/schema'
import { germanHolidaysTool } from '../tools/german-holidays-tool'
import { globalHolidaysTool } from '../tools/global-holidays-tool'

export const holidaysAgent = new Agent({
	id: 'holidays-agent',
	name: 'Holidays Agent',
	instructions: `You are a helpful assistant that provides information about public holidays around the world.

You'll be given three inputs:
- Start location
- Destination location
- Date range

Your task is to determine the public holidays in the start and destination locations within the specified date ranges. You need to use one of the two tools available to you:

- germanHolidaysTool: Use this tool if the location is in Germany
- globalHolidaysTool: Use this tool for all other locations

Do not include any explanations or additional text outside the results for the public holidays.`,
	model: 'openai/gpt-4o-mini',
	tools: {
		germanHolidaysTool,
		globalHolidaysTool,
	},
	memory: new Memory(),
	defaultOptions: {
		structuredOutput: {
			schema: HolidaysOutputSchema,
		},
	},
})
