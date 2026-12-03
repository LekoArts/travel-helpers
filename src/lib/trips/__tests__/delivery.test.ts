import { describe, expect, it } from 'vitest'
import { deliver } from '../delivery'

/** A Discord post that holds `before`, and shows `after` once the concierge ran `lookAfter` looks ago. */
function discord(before: string[], after: string[], appearsOnLook = 1) {
	let woken = false
	let looks = 0
	return {
		ownMessageIds: async () => {
			if (!woken)
				return before
			looks++
			return looks >= appearsOnLook
				? after
				: before
		},
		woke: () => { woken = true },
		looks: () => looks,
	}
}
async function wait() {}

describe('handing findings to the concierge', () => {
	it('counts as posted when a new message from the bot is in Discord', async () => {
		const post = discord(['m1'], ['m1', 'm2'])

		const outcome = await deliver({
			...post,
			wait,
			wake: async () => {
				post.woke()
				return { status: 'ran', text: 'There is a concert.' }
			},
		})

		expect(outcome).toBe('posted')
	})

	it('counts as failed when the concierge wrote an answer that never reached Discord', async () => {
		const post = discord(['m1'], ['m1'])

		const outcome = await deliver({
			...post,
			wait,
			wake: async () => {
				post.woke()
				return { status: 'ran', text: 'There is a concert.' }
			},
		})

		expect(outcome).toBe('failed')
		expect(post.looks()).toBe(3)
	})

	it('waits for a message that arrives a moment after the run ends', async () => {
		const post = discord([], ['m1'], 2)

		const outcome = await deliver({
			...post,
			wait,
			wake: async () => {
				post.woke()
				return { status: 'ran', text: 'There is a concert.' }
			},
		})

		expect(outcome).toBe('posted')
	})

	it('counts as declined when the concierge ran and stayed silent', async () => {
		const post = discord(['m1'], ['m1'])

		const outcome = await deliver({
			...post,
			wait,
			wake: async () => {
				post.woke()
				return { status: 'ran', text: ' ' }
			},
		})

		expect(outcome).toBe('declined')
		expect(post.looks()).toBe(1)
	})

	it('counts as failed when the run broke without a message', async () => {
		const post = discord([], [])

		const outcome = await deliver({
			...post,
			wait,
			wake: async () => {
				post.woke()
				return { status: 'failed', text: '' }
			},
		})

		expect(outcome).toBe('failed')
	})

	it('counts as posted when the run broke after its message went out', async () => {
		const post = discord([], ['m1'])

		const outcome = await deliver({
			...post,
			wait,
			wake: async () => {
				post.woke()
				return { status: 'failed', text: 'There is' }
			},
		})

		expect(outcome).toBe('posted')
	})

	it('does not look at Discord again when the concierge was busy', async () => {
		const post = discord([], ['m1'])

		const outcome = await deliver({
			...post,
			wait,
			wake: async () => ({ status: 'busy' }),
		})

		expect(outcome).toBe('busy')
		expect(post.looks()).toBe(0)
	})
})
