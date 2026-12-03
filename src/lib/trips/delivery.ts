/** A message the bot wrote in a trip's Discord post. */
export interface OwnMessage {
	id: string
	text: string
}

/**
 * What became of the concierge's run on the findings.
 * - `ran`: it ran to the end.
 * - `failed`: it broke.
 * - `elsewhere`: the findings went into a run this server cannot watch.
 * - `busy`: it was in another run and never got them.
 */
export type RunEnd = 'ran' | 'failed' | 'elsewhere' | 'busy'

export interface Handover<F extends { url: string }> {
	/** The bot's own recent messages in the trip's Discord post. */
	ownMessages: () => Promise<OwnMessage[]>
	/** Start the concierge on these findings and wait until its run ends. */
	wake: (findings: F[]) => Promise<{ end: 'ran' | 'failed', text: string } | { end: 'elsewhere' | 'busy' }>
	wait?: (ms: number) => Promise<unknown>
}

export interface Delivered<F> {
	/** The findings whose link is in a message of the bot in Discord. */
	told: F[]
	/** Nothing when every finding was in Discord already and the concierge was not woken. */
	end?: RunEnd
}

/** Looks at Discord after a run this server watched, and the wait between them. */
const LOOKS = { count: 3, waitMs: 3000 }
/** The same for a run somewhere else, whose end cannot be seen. */
const LOOKS_ELSEWHERE = { count: 6, waitMs: 20_000 }

/**
 * Hand findings over and find out which of them the trip was told by reading
 * Discord itself. A run that ends well says nothing about whether its message
 * was sent, and a new message from the bot may be about something else, so a
 * finding counts as told only when its own link is in one of the bot's messages.
 */
export async function deliver<F extends { url: string }>(findings: F[], { ownMessages, wake, wait = ms => new Promise(resolve => setTimeout(resolve, ms)) }: Handover<F>): Promise<Delivered<F>> {
	const inDiscord = async (wanted: F[]) => {
		const texts = (await ownMessages()).map(message => message.text)
		return wanted.filter(finding => texts.some(text => text.includes(finding.url)))
	}
	// A message can be in Discord from a run that died before it was recorded.
	const already = await inDiscord(findings)
	const open = findings.filter(finding => !already.includes(finding))
	if (open.length === 0)
		return { told: already }

	const run = await wake(open)
	if (run.end === 'busy')
		return { told: already, end: 'busy' }

	// A message can still be on its way when the run ends. Silence needs no second look.
	let looks = LOOKS_ELSEWHERE
	if ('text' in run) {
		looks = run.text.trim() !== ''
			? LOOKS
			: { ...LOOKS, count: 1 }
	}
	let told: F[] = []
	for (let look = 1; look <= looks.count; look++) {
		told = await inDiscord(open)
		if (told.length > 0 || look === looks.count)
			break
		await wait(looks.waitMs)
	}
	return {
		told: [
			...already,
			...told,
		],
		end: run.end,
	}
}
