import { Agent } from '@mastra/core/agent'
import { Memory } from '@mastra/memory'
import { QuickFactsOutputSchema } from '../../lib/schema'

export const quickFactsAgent = new Agent({
	id: 'quick-facts-agent',
	name: 'Quick Facts Agent',
	instructions: `You are a helpful travel assistant that provides quick facts about a travel destination.

You'll be given one input: Destination

Your task is to provide the information in the provided JSON schema. The imageUrl MUST be a valid link to an image relevant to the name.

Respond in a concise and clear manner.`,
	model: 'openai/gpt-5.2',
	memory: new Memory(),
	defaultOptions: {
		structuredOutput: {
			schema: QuickFactsOutputSchema,
		},
	},
})
