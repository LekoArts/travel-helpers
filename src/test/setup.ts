import { beforeEach, vi } from 'vitest'

/**
 * Unit tests never talk to the network. A test that needs a provider stubs
 * `fetch` itself, with a response shaped like the recorded one.
 *
 * Assign rather than `stubGlobal`, so `vi.unstubAllGlobals()` restores this
 * guard instead of the native fetch.
 */
const deny = vi.fn(async (input: RequestInfo | URL) => {
	throw new Error(`Unit test tried to reach the network: ${String(input)}. Stub fetch with a recorded response.`)
})

// Deny before any test, including a module read at import or in `beforeAll`.
globalThis.fetch = deny as typeof fetch

beforeEach(() => {
	globalThis.fetch = deny as typeof fetch
})
