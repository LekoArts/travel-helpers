import { Agent } from '@mastra/core/agent'
import { Memory } from '@mastra/memory'
import { QuickFactsOutputSchema } from '../../lib/schema'

export const quickFactsAgent = new Agent({
	id: 'quick-facts-agent',
	name: 'Quick Facts Agent',
	instructions: `You are a helpful travel assistant that provides quick facts about a travel destination.

You'll be given one input: Destination

Your task is to provide the following information about the destination in the provided JSON format. Add these items to the JSON:
- Top 5 sightseeing spots with their names and a link to more information
- Top 5 local dishes with their names and a link to more information
- Top 5 photo spots with their names and a link to more information
- Top 5 viewpoints with their names and a link to more information
- Top 5 activities with their names and a link to more information

Respond in a concise and clear manner, use bullet points. Do not include any other information. Do not add any headings.`,
	model: 'openai/gpt-4o-mini',
	memory: new Memory(),
	defaultOptions: {
		structuredOutput: {
			schema: QuickFactsOutputSchema,
		},
	},
})
