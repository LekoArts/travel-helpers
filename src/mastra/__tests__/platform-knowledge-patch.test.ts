import { PlatformKnowledge } from '@mastra/platform'
import { afterEach, describe, expect, it, vi } from 'vitest'

// patches/@mastra__platform.patch: the hosted store forwarded getPage only through its Proxy, so
// inherited helpers such as getPageParents called the base stub and failed. Writing a page whose
// body links a page that is not there yet went through that helper and lost the agent's answer.
describe('hosted Knowledge storage', () => {
	afterEach(() => vi.unstubAllGlobals())

	it('forwards getPage when an inherited helper walks page parents', async () => {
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
		const knowledge = new PlatformKnowledge({ accessToken: 'token', instanceId: 'kn_test', apiUrl: 'https://knowledge.test' })
		const store = await knowledge.getStorage()

		const parents = await store.getPageParents({ parentId: 'p1', read: 'all' })

		expect(asked).toEqual(['getPage'])
		expect(parents.map(page => page.id)).toEqual(['p1'])
	})
})
