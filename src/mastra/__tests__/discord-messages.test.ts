import { DiscordAdapter } from '@chat-adapter/discord'
import { describe, expect, it, vi } from 'vitest'
import { DISCORD_LIMIT, discordLength, postInParts, splitForDiscord, splitLongDiscordMessages } from '../discord-messages'

const paragraph = (words: number, word = 'twelve chars') => Array.from<string>({ length: words }).fill(word).join(' ')

/** A stand-in for the adapter's own postMessage that records what it was given. */
function poster() {
	const posted: unknown[] = []
	const post = vi.fn(async (_threadId: string, message: unknown) => {
		posted.push(message)
		return { id: `m${posted.length}`, threadId: 't', raw: {} }
	})
	return {
		post,
		posted,
		inParts: postInParts(post as unknown as DiscordAdapter['postMessage']),
	}
}

describe('splitForDiscord', () => {
	it('leaves a message that fits as one', () => {
		expect(splitForDiscord('Short answer.')).toEqual(['Short answer.'])
	})

	it('cuts between paragraphs, and loses no word', () => {
		const paragraphs = Array.from({ length: 6 }, (_, i) => `Part ${i}: ${paragraph(60)}`)
		const pieces = splitForDiscord(paragraphs.join('\n\n'))

		expect(pieces.length).toBeGreaterThan(1)
		for (const piece of pieces) {
			expect(discordLength(piece)).toBeLessThanOrEqual(DISCORD_LIMIT)
			expect(piece).toMatch(/^Part \d: /)
		}
		expect(pieces.join('\n\n')).toBe(paragraphs.join('\n\n'))
	})

	it('cuts one long paragraph between words', () => {
		const text = paragraph(500)
		const pieces = splitForDiscord(text)

		expect(pieces.length).toBeGreaterThan(2)
		for (const piece of pieces)
			expect(discordLength(piece)).toBeLessThanOrEqual(DISCORD_LIMIT)
		expect(pieces.join(' ')).toBe(text)
	})

	it('cuts a word longer than a message anywhere', () => {
		const text = 'x'.repeat(5000)
		const pieces = splitForDiscord(text)

		expect(pieces.map(piece => piece.length)).toEqual([2000, 2000, 1000])
	})

	it('counts what Discord gets, not what the model wrote', () => {
		const text = paragraph(250, '@alice')
		expect(text.length).toBeLessThan(DISCORD_LIMIT)
		expect(discordLength(text)).toBeGreaterThan(DISCORD_LIMIT)

		for (const piece of splitForDiscord(text))
			expect(discordLength(piece)).toBeLessThanOrEqual(DISCORD_LIMIT)
	})

	it('splits a long answer without taking long', () => {
		const started = Date.now()
		splitForDiscord(paragraph(2000))
		expect(Date.now() - started).toBeLessThan(2000)
	})
})

describe('postInParts', () => {
	it('posts a message that fits as it is', async () => {
		const { post, posted, inParts } = poster()
		const message = { markdown: 'Short answer.' }

		const sent = await inParts.call({} as DiscordAdapter, 'thread', message)

		expect(posted).toEqual([message])
		expect(post).toHaveBeenCalledTimes(1)
		expect(sent.id).toBe('m1')
	})

	it('posts a long answer as several messages in order, and answers with the first', async () => {
		const { posted, inParts } = poster()
		const text = Array.from({ length: 6 }, (_, i) => `Part ${i}: ${paragraph(60)}`).join('\n\n')

		const sent = await inParts.call({} as DiscordAdapter, 'thread', { markdown: text })

		expect(posted.length).toBeGreaterThan(1)
		expect((posted as { markdown: string }[]).map(message => message.markdown).join('\n\n')).toBe(text)
		expect(sent.id).toBe('m1')
	})

	it('keeps plain text plain', async () => {
		const { posted, inParts } = poster()
		await inParts.call({} as DiscordAdapter, 'thread', paragraph(500))

		expect(posted.length).toBeGreaterThan(1)
		for (const message of posted)
			expect(typeof message).toBe('string')
	})

	it('leaves a message with files to the adapter', async () => {
		const { posted, inParts } = poster()
		const message = {
			markdown: paragraph(500),
			files: [
				{
					data: new Blob(['x']),
					filename: 'a.txt',
				},
			],
		}

		await inParts.call({} as DiscordAdapter, 'thread', message)

		expect(posted).toEqual([message])
	})
})

describe('splitLongDiscordMessages', () => {
	it('puts every post of the Discord adapter through postInParts, once', () => {
		const original = DiscordAdapter.prototype.postMessage
		try {
			splitLongDiscordMessages()
			const patched = DiscordAdapter.prototype.postMessage
			splitLongDiscordMessages()

			expect(patched).not.toBe(original)
			expect(DiscordAdapter.prototype.postMessage).toBe(patched)
		}
		finally {
			DiscordAdapter.prototype.postMessage = original
		}
	})
})
