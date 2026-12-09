import { Agent } from '@mastra/core/agent'
import { Knowledge, knowledgeMemoryScopes } from '@mastra/core/knowledge'
import { RequestContext } from '@mastra/core/request-context'
import { InMemoryStore } from '@mastra/core/storage'
import { createMockModel } from '@mastra/core/test-utils/llm-mock'
import { describe, expect, it } from 'vitest'
import { setTraveler } from '../../lib/trips/access'
import { KNOWLEDGE_WRITE_TOOLS, KnowledgeWriteGuard, mayWriteKnowledge, TEST_PERSON } from '../knowledge'

const deployed = { NODE_ENV: 'production' } as NodeJS.ProcessEnv

function contextFor(personId: string): RequestContext {
	const context = new RequestContext()
	setTraveler(context, {
		personId,
		name: personId,
		place: 'trip',
		tripId: 't1',
		tripIds: ['t1'],
	})
	return context
}

describe('mayWriteKnowledge', () => {
	it('lets a deployed run write', () => {
		expect(mayWriteKnowledge(contextFor('ada'), deployed)).toBe(true)
		expect(mayWriteKnowledge(undefined, deployed)).toBe(true)
	})

	it('never lets the test person write, even on a deploy', () => {
		expect(mayWriteKnowledge(contextFor(TEST_PERSON), deployed)).toBe(false)
	})

	it('never lets mastra dev, a benchmark or a test write', () => {
		expect(mayWriteKnowledge(contextFor('ada'), { NODE_ENV: 'production', MASTRA_DEV: 'true' } as NodeJS.ProcessEnv)).toBe(false)
		expect(mayWriteKnowledge(contextFor('ada'), {} as NodeJS.ProcessEnv)).toBe(false)
		expect(mayWriteKnowledge(contextFor('ada'), { NODE_ENV: 'test' } as NodeJS.ProcessEnv)).toBe(false)
	})
})

describe('knowledgeWriteGuard on an agent with Knowledge tools', () => {
	async function toolsSent(mayWrite: boolean): Promise<string[]> {
		const sent: string[][] = []
		const agent = new Agent({
			id: 'guarded',
			name: 'Guarded',
			instructions: 'Answer.',
			model: createMockModel({
				mockText: 'Done.',
				version: 'v2',
				spyGenerate: (props: { tools?: { name: string }[] }) => sent.push((props.tools ?? []).map(tool => tool.name)),
				spyStream: (props: { tools?: { name: string }[] }) => sent.push((props.tools ?? []).map(tool => tool.name)),
			}) as never,
			knowledge: new Knowledge({
				scopes: {
					...knowledgeMemoryScopes(),
				},
				tools: true,
				storage: new InMemoryStore(),
			}),
			scopes: ['org:o1'],
			inputProcessors: [
				new KnowledgeWriteGuard(() => mayWrite),
			],
		})
		await agent.generate('Hello')
		return sent[0] ?? []
	}

	it('leaves the write tools to a run that may write', async () => {
		const tools = await toolsSent(true)
		expect(tools).toContain('knowledge_read')
		expect(tools).toContain('knowledge_note')
		expect(tools).toContain('knowledge_page')
	})

	it('takes every write tool from a run that may not, and keeps the reads', async () => {
		const tools = await toolsSent(false)
		expect(tools).toContain('knowledge_read')
		expect(tools).toContain('knowledge_search')
		for (const name of KNOWLEDGE_WRITE_TOOLS)
			expect(tools).not.toContain(name)
	})
})
