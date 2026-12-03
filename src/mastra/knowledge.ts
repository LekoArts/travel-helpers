import type { AgentConfig } from '@mastra/core/agent'
import type { FleetAgentId } from './fleet'
import process from 'node:process'
import { PlatformKnowledge } from '@mastra/platform'
import { fleet, travelerScopes } from './fleet'
import { currentTraveler } from './traveler'

const orgId = process.env.MASTRA_ORGANIZATION_ID

/**
 * The fleet's shared Knowledge on Mastra Platform. A deploy gets the instance
 * and its token from the platform. Locally it is off unless `.env` names the organization, the instance and a token.
 */
const token = process.env.MASTRA_KNOWLEDGE_ACCESS_TOKEN || process.env.MASTRA_PLATFORM_ACCESS_TOKEN
export const knowledge = orgId && token && process.env.MASTRA_KNOWLEDGE_INSTANCE_ID
	// Each agent's persona page and its role's rules page are pinned into every run.
	? new PlatformKnowledge({
			tools: true,
			pinnedContext: { maxTokens: 1000 },
		})
	: undefined

/**
 * The `scopes` option for one agent. Knowledge scopes a caller sent are
 * dropped: a run holds what the gate's traveler allows, and none when there is
 * no traveler. Memory's own `resource:` and `thread:` scopes pass through.
 */
export function knowledgeScopes(agentId: FleetAgentId): AgentConfig['scopes'] {
	return ({ scopes, requestContext }) =>
		travelerScopes(agentId, orgId, currentTraveler(requestContext), scopes)
}

/**
 * The `metadata` option for one agent. Its role decides which rules page in
 * Knowledge a run gets pinned: `agent:persona:role:<role>#rules`, next to the
 * agent's own `agent:<id>#persona`. Both are written in Studio, not by agents.
 */
export function persona(agentId: FleetAgentId) {
	return {
		persona: { role: fleet[agentId].role },
	}
}
