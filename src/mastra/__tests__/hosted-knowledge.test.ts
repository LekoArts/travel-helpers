import { PlatformKnowledge } from '@mastra/platform'
import { afterEach, describe, expect, it, vi } from 'vitest'

const hosted = () => new PlatformKnowledge({ accessToken: 'token', instanceId: 'kn_test', apiUrl: 'https://knowledge.test' })

// Writing a page whose body links a page that is not there yet walks the page's parents.
// Before @mastra/platform 0.5.0-alpha.15 that walk failed with "does not expose getPage" (mastra-ai/mastra#33654).
describe('hosted Knowledge reads', () => {
	afterEach(() => vi.unstubAllGlobals())

	it('reach the service when core walks page parents', async () => {
		const asked: string[] = []
		vi.stubGlobal('fetch', vi.fn(async (url: string) => {
			const operation = String(url).split('/operations/')[1]!
			asked.push(operation)
			const result = operation === 'getPage'
				? {
						id: 'p1',
						isScope: true,
						address: 'trip:o:t',
						parentId: null,
					}
				: null
			return new Response(JSON.stringify({ result }), { status: 200 })
		}))
		const store = await hosted().getStorage()

		const parents = await store.getPageParents({ parentId: 'p1', read: 'all' })

		expect(asked).toEqual(['getPage'])
		expect(parents.map(page => page.id)).toEqual(['p1'])
	})
})
