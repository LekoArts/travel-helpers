import { describe, expect, it } from 'vitest'
import { deliver } from '../delivery'

const concert = { key: 'c', url: 'https://example.com/concert' }
const fare = { key: 'f', url: 'https://example.com/fare' }
async function wait() {}

/** A Discord post. Messages given to `post` show up on the given look after the concierge was woken. */
function discord(before: string[] = []) {
	const messages = before.map((text, index) => ({ id: `old-${index}`, text, onLook: 0 }))
	let looks = 0
	let woken: typeof concert[] | undefined
	return {
		ownMessages: async () => {
			if (woken)
				looks++
			return messages.filter(message => message.onLook <= looks)
		},
		post: (text: string, onLook = 1) => messages.push({ id: `new-${messages.length}`, text, onLook }),
		wakeWith: (end: 'ran' | 'failed', text: string) => async (findings: typeof concert[]) => {
			woken = findings
			return { end, text }
		},
		looks: () => looks,
		woken: () => woken,
	}
}

describe('handing findings to the concierge', () => {
	it('counts a finding as told when its link is in a new message from the bot', async () => {
		const post = discord(['Hello!'])
		post.post(`There is a concert: ${concert.url}`)

		const result = await deliver([concert], {
			...post,
			wait,
			wake: post.wakeWith('ran', 'There is a concert.'),
		})

		expect(result).toEqual({
			told: [concert],
			end: 'ran',
		})
	})

	it('counts only the findings the concierge passed on', async () => {
		const post = discord()
		post.post(`Fares dropped: <${fare.url}>`)

		const result = await deliver([concert, fare], {
			...post,
			wait,
			wake: post.wakeWith('ran', 'Fares dropped.'),
		})

		expect(result.told).toEqual([fare])
	})

	it('is not fooled by another message the bot posts meanwhile', async () => {
		const post = discord()
		post.post('I only work for people who have been added.')

		const result = await deliver([concert], {
			...post,
			wait,
			wake: post.wakeWith('failed', ''),
		})

		expect(result).toEqual({ told: [], end: 'failed' })
	})

	it('counts nothing when the concierge wrote an answer that never reached Discord', async () => {
		const post = discord()

		const result = await deliver([concert], {
			...post,
			wait,
			wake: post.wakeWith('ran', `See ${concert.url}`),
		})

		expect(result).toEqual({ told: [], end: 'ran' })
		expect(post.looks()).toBe(3)
	})

	it('waits for a message that arrives a moment after the run ends', async () => {
		const post = discord()
		post.post(`See ${concert.url}`, 2)

		const result = await deliver([concert], {
			...post,
			wait,
			wake: post.wakeWith('ran', 'See it.'),
		})

		expect(result.told).toEqual([concert])
	})

	it('looks once when the concierge stayed silent', async () => {
		const post = discord()

		const result = await deliver([concert], {
			...post,
			wait,
			wake: post.wakeWith('ran', ' '),
		})

		expect(result).toEqual({ told: [], end: 'ran' })
		expect(post.looks()).toBe(1)
	})

	it('counts what went out before the run broke, and nothing more', async () => {
		const post = discord()
		post.post(`First: ${concert.url}`)

		const result = await deliver([concert, fare], {
			...post,
			wait,
			wake: post.wakeWith('failed', 'First'),
		})

		expect(result).toEqual({
			told: [concert],
			end: 'failed',
		})
	})

	it('does not wake the concierge for a finding that is in Discord already', async () => {
		const post = discord([`Yesterday: ${concert.url}`])
		post.post(`Fares: ${fare.url}`)

		const result = await deliver([concert, fare], {
			...post,
			wait,
			wake: post.wakeWith('ran', 'Fares.'),
		})

		expect(post.woken()).toEqual([fare])
		expect(result.told).toEqual([concert, fare])

		const again = discord([`Yesterday: ${concert.url}`])
		expect(await deliver([concert], {
			...again,
			wait,
			wake: again.wakeWith('ran', 'x'),
		})).toEqual({
			told: [concert],
		})
		expect(again.woken()).toBeUndefined()
	})

	it('keeps looking for a while when the findings went into a run it cannot watch', async () => {
		const post = discord()
		let looks = 0
		const ownMessages = async () => ++looks >= 5
			? [
					{ id: 'm', text: concert.url },
				]
			: []

		const result = await deliver([concert], {
			ownMessages,
			wait,
			wake: async () => ({ end: 'elsewhere' }),
		})

		expect(result).toEqual({
			told: [concert],
			end: 'elsewhere',
		})
		expect(post.woken()).toBeUndefined()
	})

	it('does not look again when the concierge was busy', async () => {
		let looks = 0

		const result = await deliver([concert], {
			ownMessages: async () => {
				looks++
				return []
			},
			wait,
			wake: async () => ({ end: 'busy' }),
		})

		expect(result).toEqual({ told: [], end: 'busy' })
		expect(looks).toBe(1)
	})
})
