import type { OutputProcessor } from '@mastra/core/processors'
import type { ChunkType } from '@mastra/core/stream'

/** Discord cuts a message off at 2,000 characters. This leaves room for the notice and for markup Discord adds. */
export const REPLY_LIMIT = 1800
export const CUT_NOTICE = '\n\n… Cut here for length. Ask for the rest.'

/** How much of the message being written has gone out, and whether it was cut. */
export interface ReplyProgress {
	sent: number
	cut: boolean
}

/**
 * The part of the next piece of text that still fits in the message being
 * written. The piece that crosses the limit is cut at a word and ends with a
 * notice, and everything after it is dropped (null).
 */
export function fitReply(progress: ReplyProgress, text: string): string | null {
	if (progress.cut)
		return null
	const room = REPLY_LIMIT - progress.sent
	if (text.length <= room) {
		progress.sent += text.length
		return text
	}
	progress.cut = true
	const head = text.slice(0, room)
	const lastSpace = head.search(/\s\S*$/)
	return (lastSpace > 0
		? head.slice(0, lastSpace)
		: head) + CUT_NOTICE
}

/**
 * Keeps each message an agent writes into a chat channel inside Discord's
 * limit. The agent is told to stay short, but a streamed message that runs
 * over is cut off by Discord without a word, so the cut is made here and said
 * out loud. A message ends where a step ends: the channel starts a new one
 * after every step and tool call.
 *
 * Runs outside a channel are left alone, among them the one that returns
 * decisions on scout findings as structured text.
 */
export const replyLimit = {
	id: 'reply-limit',
	async processOutputStream({ part, state, requestContext }): Promise<ChunkType | null> {
		if (!requestContext?.get('channel'))
			return part
		const progress = (state.reply ??= { sent: 0, cut: false }) as ReplyProgress
		if (part.type !== 'text-delta') {
			if (part.type === 'step-finish' || part.type === 'step-start' || part.type === 'tool-call')
				state.reply = { sent: 0, cut: false }
			return part
		}
		const text = fitReply(progress, part.payload.text)
		return text === null
			? null
			: {
					...part,
					payload: { ...part.payload, text },
				}
	},
} satisfies OutputProcessor
