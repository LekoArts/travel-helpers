import type { ChunkType } from '@mastra/core/stream'
import { RequestContext } from '@mastra/core/request-context'
import { describe, expect, it } from 'vitest'
import { CUT_NOTICE, fitReply, REPLY_LIMIT, replyLimit } from '../reply-limit'

const DISCORD_LIMIT = 2000

function delta(text: string) {
	return {
		type: 'text-delta',
		runId: 'r',
		from: 'AGENT',
		payload: { id: 't', text },
	} as ChunkType
}

/** Feeds chunks through the processor the way one run does, and returns the text that came out per message. */
async function run(chunks: ChunkType[], inChannel = true) {
	const requestContext = new RequestContext()
	if (inChannel)
		requestContext.set('channel', { platform: 'discord' })
	const state: Record<string, unknown> = {}
	const messages = ['']
	for (const part of chunks) {
		const out = await replyLimit.processOutputStream({
			part,
			streamParts: [],
			state,
			requestContext,
			abort: () => { throw new Error('abort') },
		} as never)
		if (part.type === 'step-finish')
			messages.push('')
		else if (out?.type === 'text-delta')
			messages[messages.length - 1] += out.payload.text
	}
	return messages
}

describe('fitReply', () => {
	it('passes text through while it fits', () => {
		const progress = { sent: 0, cut: false }
		expect(fitReply(progress, 'Hello')).toBe('Hello')
		expect(progress).toEqual({ sent: 5, cut: false })
	})

	it('cuts the piece that crosses the limit at a word and says so', () => {
		const progress = { sent: REPLY_LIMIT - 10, cut: false }
		expect(fitReply(progress, 'one two three four')).toBe(`one two${CUT_NOTICE}`)
		expect(fitReply(progress, 'more')).toBeNull()
	})

	it('cuts mid-word when the piece has no space to cut at', () => {
		const progress = { sent: REPLY_LIMIT - 3, cut: false }
		expect(fitReply(progress, 'abcdefgh')).toBe(`abc${CUT_NOTICE}`)
	})
})

describe('replyLimit', () => {
	it('keeps a long streamed answer inside Discord\'s limit and ends it with the notice', async () => {
		const [message] = await run(Array.from({ length: 400 }, () => delta('twelve chars ')))
		expect(message.length).toBeLessThanOrEqual(DISCORD_LIMIT)
		expect(message.endsWith(CUT_NOTICE)).toBe(true)
		expect(message.length).toBeGreaterThan(REPLY_LIMIT - 20)
	})

	it('leaves a short answer as it is', async () => {
		expect(await run([
			delta('Short '),
			delta('answer.'),
		])).toEqual(['Short answer.'])
	})

	it('starts counting again for the message after a step', async () => {
		const long = Array.from({ length: 400 }, () => delta('twelve chars '))
		const messages = await run([
			...long,
			{ type: 'step-finish' } as ChunkType,
			delta('Second message.'),
		])
		expect(messages[0].endsWith(CUT_NOTICE)).toBe(true)
		expect(messages[1]).toBe('Second message.')
	})

	it('does not touch a run outside a channel', async () => {
		const [message] = await run(Array.from({ length: 400 }, () => delta('twelve chars ')), false)
		expect(message.length).toBe(400 * 13)
	})
})
