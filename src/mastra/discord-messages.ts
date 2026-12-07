import { DiscordAdapter, DiscordFormatConverter } from '@chat-adapter/discord'

/** Discord takes at most 2,000 characters in a message. */
export const DISCORD_LIMIT = 2000

const converter = new DiscordFormatConverter()

/**
 * How long a message is once it is turned into what Discord gets. That is not
 * the length of what the model wrote: `@name` becomes `<@name>`, and tables and
 * lists are written out again.
 */
export function discordLength(markdown: string): number {
	return converter.renderPostable({ markdown }).length
}

const fits = (text: string) => discordLength(text) <= DISCORD_LIMIT

/**
 * Rendering can lengthen a text, and shortens it by little: no start of a
 * text longer than this, as written, is tried. That keeps each render short,
 * so cutting takes time in step with the text's length.
 */
const MOST_TRIED = DISCORD_LIMIT * 2

/** How many of the first `count` items, at most, still fit; found by halving, as rendering is slow. */
function mostThatFit(count: number, fitsFirst: (n: number) => boolean): number {
	let low = 0
	let high = count
	while (low < high) {
		const middle = Math.ceil((low + high) / 2)
		if (fitsFirst(middle))
			low = middle
		else high = middle - 1
	}
	return low
}

/** How many of `items`, from `start`, can be tried: at least one, and no more than `MOST_TRIED` characters joined. */
function triable(items: string[], start: number, between: string): number {
	let length = items[start]!.length
	let count = 1
	while (start + count < items.length && length + between.length + items[start + count]!.length <= MOST_TRIED) {
		length += between.length + items[start + count]!.length
		count++
	}
	return count
}

/** The longest start of a text with no place to cut it that still fits. */
function cutAnywhere(text: string): string[] {
	const characters = Array.from(text)
	const pieces: string[] = []
	let start = 0
	while (start < characters.length) {
		const window = characters.slice(start, start + MOST_TRIED)
		const taken = Math.max(1, mostThatFit(window.length, n => fits(window.slice(0, n).join(''))))
		pieces.push(window.slice(0, taken).join(''))
		start += taken
	}
	return pieces
}

const BREAKS = ['\n\n', '\n', ' ']

function cut(text: string, level: number): string[] {
	if (text.length <= MOST_TRIED && fits(text))
		return [text]
	const between = BREAKS[level]
	if (between === undefined)
		return cutAnywhere(text)
	const pieces: string[] = []
	const items = text.split(between)
	let start = 0
	while (start < items.length) {
		const taken = mostThatFit(triable(items, start, between), n => fits(items.slice(start, start + n).join(between)))
		if (taken === 0) {
			pieces.push(...cut(items[start]!, level + 1))
			start++
			continue
		}
		pieces.push(items.slice(start, start + taken).join(between))
		start += taken
	}
	return pieces
}

/**
 * The most of one answer that is posted. Past it a reader stops, and every
 * further message is one more call to Discord, so the rest is cut with a note.
 */
export const MOST_POSTED = 40_000
export const CUT_NOTE = '[The rest was cut: the answer ran past 40,000 characters.]'

/**
 * A long answer as the messages Discord can take, in order: cut between
 * paragraphs, else between lines, else between words.
 */
export function splitForDiscord(markdown: string): string[] {
	const text = markdown.length > MOST_POSTED
		? `${markdown.slice(0, MOST_POSTED).replace(/\s+\S*$/, '')}\n\n${CUT_NOTE}`
		: markdown
	return cut(text, 0).filter(piece => piece.trim())
}

type PostMessage = DiscordAdapter['postMessage']

/** Plain text and markdown with nothing attached can be cut. */
function textOf(message: Parameters<PostMessage>[1]): { text: string, markdown: boolean } | undefined {
	if (typeof message === 'string')
		return { text: message, markdown: false }
	if (typeof message !== 'object' || message === null || !('markdown' in message))
		return undefined
	if (message.attachments?.length || message.files?.length)
		return undefined
	return { text: message.markdown, markdown: true }
}

/** Posts a message too long for Discord as several, and answers with the first. */
export function postInParts(post: PostMessage): PostMessage {
	return async function (this: DiscordAdapter, threadId, message) {
		const content = textOf(message)
		if (!content || (content.text.length <= MOST_TRIED && fits(content.text)))
			return post.call(this, threadId, message)
		const [first, ...rest] = splitForDiscord(content.text)
			.map(piece => content.markdown
				? { markdown: piece }
				: piece)
		const posted = await post.call(this, threadId, first ?? message)
		for (const piece of rest)
			await post.call(this, threadId, piece)
		return posted
	}
}

let installed = false

/**
 * The Discord adapter cuts a message over 2,000 characters off with `...` and
 * drops the rest, and neither the channel nor Connect offers a way to split it.
 * So every message the fleet posts to Discord goes through `postInParts`,
 * whichever run or workflow posts it.
 */
export function splitLongDiscordMessages() {
	if (installed)
		return
	installed = true
	DiscordAdapter.prototype.postMessage = postInParts(DiscordAdapter.prototype.postMessage)
}
