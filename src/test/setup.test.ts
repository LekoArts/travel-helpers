import { describe, expect, it, vi } from 'vitest'

describe('the test network ban', () => {
	it('comes back when a test restores the globals it stubbed', async () => {
		vi.stubGlobal('fetch', vi.fn())
		vi.unstubAllGlobals()

		await expect(fetch('https://example.test')).rejects.toThrow('Unit test tried to reach the network')
	})
})
