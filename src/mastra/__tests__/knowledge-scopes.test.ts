import type { KnowledgeScopeDeclarations } from '@mastra/core/knowledge'
import type { FleetAgentId } from '../fleet'
import { readFileSync } from 'node:fs'
import { Knowledge, knowledgeMemoryScopes, knowledgePersonaScopes, knowledgeScopeAddress } from '@mastra/core/knowledge'
import { InMemoryStore } from '@mastra/core/storage'
import { describe, expect, it } from 'vitest'
import { fleet, runScopes } from '../fleet'

const declared = JSON.parse(readFileSync(new URL('../../../docs/architecture/knowledge/scopes.json', import.meta.url), 'utf8')) as KnowledgeScopeDeclarations

// The hosted service adds Memory's, the persona and its own org-edit scopes to every instance.
const knowledge = new Knowledge({
	id: 'scopes-check',
	storage: new InMemoryStore(),
	scopes: {
		...knowledgeMemoryScopes(),
		'org:$orgId:edit': { access: [] },
		...knowledgePersonaScopes(),
		...declared,
	},
})

const org = 'org1'

/** What one run holds: its Memory scopes, the scopes the fleet gives it, and the identities Knowledge mints for it. */
function heldBy(agentId: FleetAgentId, resourceId: string, threadId: string, scopes: string[]): string[] {
	const resource = knowledgeScopeAddress('resource:$resourceId', { resourceId })
	const user = resource.slice('resource:'.length)
	const role = fleet[agentId].role
	return [
		resource,
		knowledgeScopeAddress('thread:$threadId', { threadId }),
		...scopes,
		`agent:${agentId}`,
		`agent:${agentId}:org:${org}`,
		`agent:${agentId}:user:${user}`,
		`agent:persona:role:${role}`,
		`agent:persona:role:${role}:org:${org}`,
		`agent:persona:role:${role}:user:${user}`,
	]
}

describe('the run scopes against the hosted scope rules', () => {
	it('lets a DM concierge run hold several trips and the person\'s private area', async () => {
		const held = heldBy('concierge', 'person:maya', 'dm:maya', runScopes('concierge', {
			orgId: org,
			userId: 'maya',
			tripIds: ['t1', 't2'],
		}))
		const access = await knowledge.explainAccess(held, { scope: `private:${org}:maya` })
		expect(access.role).toBe('editor')
	})

	it('lets a specialist asked from a trip post add to that trip', async () => {
		const held = heldBy('transport', 'trip:t1', 'transport:trip:t1', runScopes('transport', {
			orgId: org,
			tripIds: ['t1'],
		}))
		const access = await knowledge.explainAccess(held, { scope: `trip:${org}:t1` })
		expect(access.role).toBe('contributor')
	})

	it('refuses a run that reaches two Memory resources', async () => {
		const held = [
			...heldBy('transport', 'trip:t1', 'x', [`org:${org}`]),
			knowledgeScopeAddress('resource:$resourceId', { resourceId: 'trip:t2' }),
		]
		await expect(knowledge.explainAccess(held, { scope: `org:${org}` })).rejects.toThrow(/more than one/)
	})
})
