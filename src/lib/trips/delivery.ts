/**
 * How handing findings to the concierge ended.
 * - `posted`: a new message from the bot is in the trip's Discord post.
 * - `declined`: the concierge ran, wrote nothing and nothing was posted.
 * - `failed`: its run broke, or it wrote an answer that never reached Discord.
 * - `busy`: it was in the middle of another run on that conversation.
 */
export type Delivery = 'posted' | 'declined' | 'failed' | 'busy'

export interface Handover {
	/** The ids of the bot's own recent messages in the trip's Discord post. */
	ownMessageIds: () => Promise<string[]>
	/** Start the concierge on the findings and wait until its run ends. */
	wake: () => Promise<{ status: 'ran' | 'failed', text: string } | { status: 'busy' }>
	wait?: (ms: number) => Promise<unknown>
}

const LOOKS = 3
const BETWEEN_LOOKS_MS = 3000

/**
 * Hand findings over and find out what happened by looking at Discord itself:
 * a run that ends well says nothing about whether its message was sent.
 */
export async function deliver({ ownMessageIds, wake, wait = ms => new Promise(resolve => setTimeout(resolve, ms)) }: Handover): Promise<Delivery> {
	const before = new Set(await ownMessageIds())
	const run = await wake()
	if (run.status === 'busy')
		return 'busy'

	const wrote = run.text.trim() !== ''
	for (let look = 1; look <= LOOKS; look++) {
		if ((await ownMessageIds()).some(id => !before.has(id)))
			return 'posted'
		// A message can still be on its way when the run ends. Silence needs no second look.
		if (!wrote || look === LOOKS)
			break
		await wait(BETWEEN_LOOKS_MS)
	}
	return run.status === 'failed' || wrote
		? 'failed'
		: 'declined'
}
