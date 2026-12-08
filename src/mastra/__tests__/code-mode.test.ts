import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const platformEnv = {
	MASTRA_PROJECT_ID: 'project-test',
	MASTRA_ENVIRONMENT_ID: 'environment-test',
	MASTRA_PLATFORM_ACCESS_TOKEN: 'token-test',
}

describe('code mode', () => {
	beforeEach(() => {
		vi.resetModules()
		vi.stubEnv('MASTRA_PROJECT_ID', '')
		vi.stubEnv('MASTRA_ENVIRONMENT_ID', '')
		vi.stubEnv('MASTRA_PLATFORM_ACCESS_TOKEN', '')
		vi.stubEnv('MASTRA_PLATFORM_SECRET_KEY', '')
		vi.stubEnv('MASTRA_ORGANIZATION_ID', '')
		vi.stubEnv('MASTRA_KNOWLEDGE_INSTANCE_ID', '')
	})

	afterEach(() => {
		vi.unstubAllEnvs()
	})

	it('leaves tools and instructions alone when there is no Platform sandbox', async () => {
		const { codeMode, codeModeAvailable } = await import('../code-mode')
		const tools = {
			alpha: { id: 'alpha' },
		}

		expect(codeModeAvailable).toBe(false)
		expect(codeMode(tools as never)).toEqual({ tools, instructions: '' })
	}, 30_000) // the first import loads Mastra, which takes seconds while the whole suite runs

	it('adds execute_typescript and its instructions when Platform is configured', async () => {
		vi.stubEnv('MASTRA_PROJECT_ID', platformEnv.MASTRA_PROJECT_ID)
		vi.stubEnv('MASTRA_ENVIRONMENT_ID', platformEnv.MASTRA_ENVIRONMENT_ID)
		vi.stubEnv('MASTRA_PLATFORM_ACCESS_TOKEN', platformEnv.MASTRA_PLATFORM_ACCESS_TOKEN)

		const { codeMode, codeModeAvailable } = await import('../code-mode')
		const tools = {
			alpha: { id: 'alpha' },
		}
		const mode = codeMode(tools as never)

		expect(codeModeAvailable).toBe(true)
		expect(Object.keys(mode.tools).sort()).toEqual(['alpha', 'execute_typescript'])
		expect(mode.instructions).toContain('execute_typescript')
		expect(mode.instructions).toContain('external_alpha')
	})

	it('keeps web search a direct tool only, since the provider runs it and a program cannot', async () => {
		vi.stubEnv('MASTRA_PROJECT_ID', platformEnv.MASTRA_PROJECT_ID)
		vi.stubEnv('MASTRA_ENVIRONMENT_ID', platformEnv.MASTRA_ENVIRONMENT_ID)
		vi.stubEnv('MASTRA_PLATFORM_ACCESS_TOKEN', platformEnv.MASTRA_PLATFORM_ACCESS_TOKEN)

		const { webSearchTool } = await import('@mastra/core/tools')
		const { codeMode } = await import('../code-mode')
		const mode = codeMode({
			alpha: { id: 'alpha' },
			web_search: webSearchTool,
		} as never)

		expect(Object.keys(mode.tools).sort()).toEqual(['alpha', 'execute_typescript', 'web_search'])
		expect(mode.instructions).toContain('external_alpha')
		expect(mode.instructions).not.toContain('external_web_search')
		expect(mode.instructions).toContain('call web_search directly')
	})

	it('keeps Knowledge tools out of programs, as the agent holds them directly', async () => {
		vi.stubEnv('MASTRA_PROJECT_ID', platformEnv.MASTRA_PROJECT_ID)
		vi.stubEnv('MASTRA_ENVIRONMENT_ID', platformEnv.MASTRA_ENVIRONMENT_ID)
		vi.stubEnv('MASTRA_PLATFORM_ACCESS_TOKEN', platformEnv.MASTRA_PLATFORM_ACCESS_TOKEN)
		vi.stubEnv('MASTRA_ORGANIZATION_ID', 'org-test')
		vi.stubEnv('MASTRA_KNOWLEDGE_INSTANCE_ID', 'kn-test')

		const { codeMode } = await import('../code-mode')
		const mode = codeMode({
			alpha: { id: 'alpha' },
		} as never)

		expect(mode.instructions).toContain('external_alpha')
		expect(mode.instructions).not.toContain('external_knowledge_')
		expect(mode.instructions).toContain('call the knowledge_ tools directly')
	})

	it('gives every specialist and scout code mode, and leaves the concierge direct', async () => {
		vi.stubEnv('MASTRA_PROJECT_ID', platformEnv.MASTRA_PROJECT_ID)
		vi.stubEnv('MASTRA_ENVIRONMENT_ID', platformEnv.MASTRA_ENVIRONMENT_ID)
		vi.stubEnv('MASTRA_PLATFORM_ACCESS_TOKEN', platformEnv.MASTRA_PLATFORM_ACCESS_TOKEN)

		const { concierge } = await import('../agents/concierge')
		const specialists = {
			'flights': () => import('../agents/flights'),
			'destination-research': () => import('../agents/destination-research'),
			'transport': () => import('../agents/transport'),
			'itinerary': () => import('../agents/itinerary'),
			'accommodation': () => import('../agents/accommodation'),
			'food': () => import('../agents/food'),
			'budget': () => import('../agents/budget'),
			'requirements': () => import('../agents/requirements'),
			'photography': () => import('../agents/photography'),
			'event-scout': () => import('../agents/event-scout'),
			'deal-watch': () => import('../agents/deal-watch'),
		} as const

		expect(Object.keys(await concierge.listTools())).not.toContain('execute_typescript')

		for (const [id, load] of Object.entries(specialists)) {
			const agent = Object.values(await load())[0]
			const tools = Object.keys(await agent.listTools())
			expect(tools, id).toContain('execute_typescript')
			expect(tools, id).toContain('web_search')
			expect(await agent.getInstructions(), id).toContain('execute_typescript')
		}
	})

	it('leaves destination research direct when Platform is not configured', async () => {
		const { destinationResearch } = await import('../agents/destination-research')

		expect(Object.keys(await destinationResearch.listTools())).not.toContain('execute_typescript')
		expect(await destinationResearch.getInstructions()).not.toContain('execute_typescript')
	})
})
