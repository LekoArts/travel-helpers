import type { KnowledgePropertySchema, KnowledgeScopeDeclarations } from '@mastra/core/knowledge'
import type { FleetAgentId } from '../fleet'
import { readFileSync } from 'node:fs'
import { Knowledge, knowledgeMemoryScopes, knowledgePersonaScopes, knowledgeScopeAddress } from '@mastra/core/knowledge'
import { InMemoryStore } from '@mastra/core/storage'
import { describe, expect, it } from 'vitest'
import { fleet, runScopes } from '../fleet'
import { PLACE_FACT_SCHEMA } from '../knowledge'

const declared = JSON.parse(readFileSync(new URL('../../../docs/architecture/knowledge/scopes.json', import.meta.url), 'utf8')) as KnowledgeScopeDeclarations
const propertySchemas = JSON.parse(readFileSync(new URL('../../../docs/architecture/knowledge/property-schemas.json', import.meta.url), 'utf8')) as Record<string, KnowledgePropertySchema>

// The hosted service adds Memory's, the persona and its own org-edit scopes to every instance.
const knowledge = new Knowledge({
	id: 'scopes-check',
	storage: new InMemoryStore(),
	tools: true,
	propertySchemas,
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

interface Tool { execute: (input: unknown, context: unknown) => Promise<{ page?: { ref: string }, item?: { ref: string, version: number }, removed?: string }> }

describe('facts on a place\'s page', () => {
	const place = `place:${org}:lisbon-pt`
	const toolsOf = (agentId: FleetAgentId) => {
		const tools = knowledge.createTools({
			read: true,
			write: true,
			principals: runScopes(agentId, {
				orgId: org,
				tripIds: ['t1'],
			}),
		}) as Record<string, Tool>
		return (name: string, input: unknown) => tools[name]!.execute(input, {
			agent: { agentId },
		})
	}

	it('takes a keyed fact from a specialist, refuses one without a key, and lets the concierge remove it', async () => {
		const transport = toolsOf('transport')
		const { page } = await transport('knowledge_page', {
			op: 'write',
			scope: place,
			name: 'Getting around',
			body: 'Facts about getting around.',
			sequence: { orderBy: 'timeline', itemSchema: PLACE_FACT_SCHEMA },
		})
		const fact = {
			op: 'append',
			in: page!.ref,
			type: 'fact',
			title: 'Zapping costs €1.72 a ride',
			links: [
				{ url: 'https://www.carris.pt/' },
			],
		}
		const { item } = await transport('knowledge_sequence', {
			...fact,
			properties: { key: 'zapping-fare' },
		})
		await expect(transport('knowledge_sequence', fact)).rejects.toThrow(/key/)
		await expect(toolsOf('food')('knowledge_sequence', { op: 'remove', item: item!.ref, version: item!.version })).rejects.toThrow()
		const { removed } = await toolsOf('concierge')('knowledge_sequence', { op: 'remove', item: item!.ref, version: item!.version })
		expect(removed).toBe(item!.ref)
	})
})
