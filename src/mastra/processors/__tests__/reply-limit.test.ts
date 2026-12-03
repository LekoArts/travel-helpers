import { Agent } from '@mastra/core/agent'
import { MastraLanguageModelV2Mock } from '@mastra/core/test-utils/llm-mock'
import { describe, expect, it } from 'vitest'
import { DECISION_RUN } from '../../../lib/trips/delivery'
import { CUT_NOTICE, discordLength, fitReply, REPLY_LIMIT, replyLimit } from '../reply-limit'

const DISCORD_LIMIT = 2000
const usage = { inputTokens: 1, outputTokens: 1, totalTokens: 2 }

/** An agent with the limit whose model writes the given pieces of text. */
function writer(pieces: string[]) {
	return new Agent({
		id: 'writer',
		name: 'Writer',
		instructions: 'Write.',
		outputProcessors: [replyLimit],
		model: new MastraLanguageModelV2Mock({
			doGenerate: async () => ({
				content: [
					{
						type: 'text',
						text: pieces.join(''),
					},
				],
				finishReason: 'stop',
				usage,
				warnings: [],
			}),
			doStream: async () => ({
				stream: new ReadableStream({
					start(controller) {
						controller.enqueue({ type: 'stream-start', warnings: [] })
						controller.enqueue({ type: 'text-start', id: 't' })
						for (const delta of pieces)
							controller.enqueue({ type: 'text-delta', id: 't', delta })
						controller.enqueue({ type: 'text-end', id: 't' })
						controller.enqueue({ type: 'finish', finishReason: 'stop', usage })
						controller.close()
					},
				}),
			}),
		} as any),
	})
}

const words = (count: number, word = 'twelve chars ') => Array.from<string>({ length: count }).fill(word)

describe('fitReply', () => {
	it('passes text through while it fits', () => {
		const progress = { written: '', cut: false }
		expect(fitReply(progress, 'Hello')).toBe('Hello')
		expect(progress).toEqual({ written: 'Hello', cut: false })
	})

	it('cuts the piece that does not fit at a word, says so, and drops the rest', () => {
		const progress = {
			written: 'word '.repeat(370),
			cut: false,
		}
		const out = fitReply(progress, 'one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen')
		expect(out).toMatch(/^one( \w+)*\n\n… Cut here/)
		expect(out?.endsWith(CUT_NOTICE)).toBe(true)
		expect(discordLength(progress.written)).toBeLessThanOrEqual(REPLY_LIMIT)
		expect(fitReply(progress, 'more')).toBeNull()
	})

	it('drops a piece without a space rather than cut inside a word or an emoji', () => {
		const progress = {
			written: 'word '.repeat(370),
			cut: false,
		}
		expect(fitReply(progress, '🙂'.repeat(60))).toBe(CUT_NOTICE)
	})

	it('measures what Discord gets, where every @name grows by two characters', () => {
		const written = '@alice '.repeat(250)
		expect(written.length).toBeLessThan(REPLY_LIMIT)
		expect(discordLength(written)).toBeGreaterThan(DISCORD_LIMIT)

		const progress = { written: '', cut: false }
		const out = words(250, '@alice ').map(piece => fitReply(progress, piece) ?? '').join('')
		expect(out.endsWith(CUT_NOTICE)).toBe(true)
		expect(discordLength(out)).toBeLessThanOrEqual(REPLY_LIMIT)
	})
})

describe('replyLimit on an agent', () => {
	it('keeps a long streamed answer inside Discord\'s limit and ends it with the notice', async () => {
		const run = await writer(words(400)).stream('Go.')
		let streamed = ''
		for await (const chunk of run.fullStream) {
			if (chunk.type === 'text-delta')
				streamed += chunk.payload.text
		}

		expect(streamed.endsWith(CUT_NOTICE)).toBe(true)
		expect(discordLength(streamed)).toBeLessThanOrEqual(REPLY_LIMIT)
		expect(streamed.length).toBeGreaterThan(REPLY_LIMIT - 100)
		expect(await run.text).toBe(streamed)
	})

	it('cuts an answer that arrives as one piece, without taking long', async () => {
		const started = Date.now()
		const run = await writer(words(2000)).generate('Go.')

		expect(run.text.endsWith(CUT_NOTICE)).toBe(true)
		expect(discordLength(run.text)).toBeLessThanOrEqual(REPLY_LIMIT)
		expect(run.text.length).toBeGreaterThan(REPLY_LIMIT - 100)
		expect(Date.now() - started).toBeLessThan(2000)
	})

	it('leaves a short answer as it is', async () => {
		const run = await writer(['Short ', 'answer.']).generate('Go.')
		expect(run.text).toBe('Short answer.')
	})

	it('counts each of two runs at once on its own', async () => {
		const agent = writer(words(120))
		const [first, second] = await Promise.all([
			agent.generate('Go.'),
			agent.generate('Go.'),
		])
		expect(first.text).toBe(words(120).join(''))
		expect(second.text).toBe(words(120).join(''))
	})

	it('does not cut the run that decides on findings', async () => {
		const run = await writer(words(400)).generate('Decide.', DECISION_RUN)
		expect(run.text).toBe(words(400).join(''))
	})
})
