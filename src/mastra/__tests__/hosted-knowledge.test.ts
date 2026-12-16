import { PlatformKnowledge } from '@mastra/platform'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { forwardHostedReads } from '../knowledge'

const hosted = () => new PlatformKnowledge({ accessToken: 'token', instanceId: 'kn_test', apiUrl: 'https://knowledge.test' })

// Writing a page whose body links a page that is not there yet walks the page's parents.
// Core does that on the store itself, which `@mastra/platform` does not forward.
describe('hosted Knowledge reads', () => {
	afterEach(() => vi.unstubAllGlobals())

	const serve = () => {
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
		return asked
	}

	it('reach the service when core walks page parents', async () => {
		const asked = serve()
		const store = await forwardHostedReads(hosted()).getStorage()

		const parents = await store.getPageParents({ parentId: 'p1', read: 'all' })

		expect(asked).toEqual(['getPage'])
		expect(parents.map(page => page.id)).toEqual(['p1'])
	})

	it('are what fails without the fix', async () => {
		serve()
		const store = await hosted().getStorage()

		await expect(store.getPageParents({ parentId: 'p1', read: 'all' })).rejects.toThrow('does not expose getPage')
	})
})
