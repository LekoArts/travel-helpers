import type { OutputProcessor } from '@mastra/core/processors'
import type { ChunkType } from '@mastra/core/stream'
import { DiscordFormatConverter } from '@chat-adapter/discord'

/** Discord cuts a message off at 2,000 characters. The rest is room for what the channel adds while it streams. */
const DISCORD_LIMIT = 2000
export const REPLY_LIMIT = DISCORD_LIMIT - 100
export const CUT_NOTICE = '\n\n… Cut here for length. Ask for the rest.'

const converter = new DiscordFormatConverter()

/**
 * How long a message is once the channel has turned it into what Discord gets.
 * That is not the length of what the model wrote: `@name` becomes `<@name>`,
 * and tables and lists are written out again.
 */
export function discordLength(markdown: string): number {
	return converter.renderPostable({ markdown }).length
}

const fits = (markdown: string) => discordLength(markdown + CUT_NOTICE) <= REPLY_LIMIT

/** The message being written so far, and whether it was cut. */
export interface ReplyProgress {
	written: string
	cut: boolean
}

/**
 * The part of the next piece of text that still fits in the message being
 * written. The piece that does not fit is cut at a word and ends with a
 * notice, and everything after it is dropped (null).
 */
export function fitReply(progress: ReplyProgress, text: string): string | null {
	if (progress.cut)
		return null
	if (fits(progress.written + text)) {
		progress.written += text
		return text
	}
	progress.cut = true
	// The places where a word ends, longest first. Only the start of the piece
	// can fit, and a whole answer may arrive as one piece.
	const ends = [
		...text.slice(0, REPLY_LIMIT).matchAll(/\s+/g),
	].map(space => space.index).reverse()
	const end = ends.find(end => fits(progress.written + text.slice(0, end)))
	const kept = end === undefined
		? ''
		: text.slice(0, end)
	progress.written += kept + CUT_NOTICE
	return kept + CUT_NOTICE
}

/** The chunks after which the channel starts a new Discord message. */
const NEW_MESSAGE = new Set<ChunkType['type']>(['step-finish', 'tool-call', 'file'])

/**
 * Keeps each message the concierge writes inside Discord's limit. It is told
 * to stay short, but a streamed message that runs over is cut off by Discord
 * without a word, so the cut is made here and said out loud.
 *
 * It applies to every run, because a run can reach Discord without saying so
 * on its request context. A run whose text is not a chat message leaves this
 * processor out (`DECISION_RUN` in `src/lib/trips/delivery.ts`).
 */
export const replyLimit = {
	id: 'reply-limit',
	async processOutputStream({ part, state }): Promise<ChunkType | null> {
		if (NEW_MESSAGE.has(part.type)) {
			delete state.reply
			return part
		}
		if (part.type !== 'text-delta')
			return part
		const progress = (state.reply ??= { written: '', cut: false }) as ReplyProgress
		const text = fitReply(progress, part.payload.text)
		return text === null
			? null
			: {
					...part,
					payload: { ...part.payload, text },
				}
	},
} satisfies OutputProcessor
