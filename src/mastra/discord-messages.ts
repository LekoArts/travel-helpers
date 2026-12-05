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

/** The longest start of a text with no place to cut it that still fits. */
function cutAnywhere(text: string): string[] {
	const pieces: string[] = []
	let rest = Array.from(text)
	while (rest.length > 0) {
		const taken = Math.max(1, mostThatFit(rest.length, n => fits(rest.slice(0, n).join(''))))
		pieces.push(rest.slice(0, taken).join(''))
		rest = rest.slice(taken)
	}
	return pieces
}

const BREAKS = ['\n\n', '\n', ' ']

function cut(text: string, level: number): string[] {
	if (fits(text))
		return [text]
	const between = BREAKS[level]
	if (between === undefined)
		return cutAnywhere(text)
	const pieces: string[] = []
	let rest = text.split(between)
	while (rest.length > 0) {
		const taken = mostThatFit(rest.length, n => fits(rest.slice(0, n).join(between)))
		if (taken === 0) {
			pieces.push(...cut(rest[0]!, level + 1))
			rest = rest.slice(1)
			continue
		}
		pieces.push(rest.slice(0, taken).join(between))
		rest = rest.slice(taken)
	}
	return pieces
}

/**
 * A long answer as the messages Discord can take, in order: cut between
 * paragraphs, else between lines, else between words.
 */
export function splitForDiscord(markdown: string): string[] {
	return cut(markdown, 0).filter(piece => piece.trim())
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
		if (!content || fits(content.text))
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
