import type { AgentConfig } from '@mastra/core/agent'
import type { FleetAgentId } from './fleet'
import process from 'node:process'
import { PlatformKnowledge } from '@mastra/platform'
import { getTraveler } from '../lib/trips/access'
import { travelerScopes } from './fleet'

const orgId = process.env.MASTRA_ORGANIZATION_ID

/**
 * The fleet's shared Knowledge on Mastra Platform. A deploy gets the instance
 * and its token from the platform. Locally it is off unless `.env` names the organization, the instance and a token.
 */
const token = process.env.MASTRA_KNOWLEDGE_ACCESS_TOKEN || process.env.MASTRA_PLATFORM_ACCESS_TOKEN
export const knowledge = orgId && token && process.env.MASTRA_KNOWLEDGE_INSTANCE_ID
	? new PlatformKnowledge({ tools: true })
	: undefined

/**
 * The `scopes` option for one agent. Whatever scopes a caller sent are dropped:
 * a run holds what the gate's traveler allows, and nothing when there is none.
 */
export function knowledgeScopes(agentId: FleetAgentId): AgentConfig['scopes'] {
	return ({ scopes, requestContext }) =>
		travelerScopes(agentId, orgId, getTraveler(requestContext), scopes)
}
