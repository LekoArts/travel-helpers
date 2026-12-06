/** What a finding needs to be handed over: its key and the link that is put under its message. */
export interface Found {
	key: string
	url: string
}

/** What the concierge decided about one finding. An empty message means: do not tell the trip. */
export interface Decision {
	key: string
	message: string
}

export interface Handover<F extends Found> {
	/** Ask the concierge which findings the trip should hear about, and in what words. */
	decide: (findings: F[]) => Promise<Decision[]>
	/** Post one message in the trip's Discord post. Throws when Discord did not take it. */
	post: (message: string) => Promise<unknown>
	/** Put a posted message into the trip's conversation, so the concierge knows it when someone answers. */
	remember: (message: string) => Promise<unknown>
	/** Say that a finding's message is about to go to Discord. False when it must not be posted. */
	claim?: (key: string) => Promise<boolean>
	/** Take that back after Discord refused the message. */
	unclaim?: (key: string) => Promise<unknown>
	/** Record a finding as told as soon as Discord took its message, so a crash later in the batch does not post it again. */
	settle?: (key: string) => Promise<unknown>
}

/**
 * How the concierge is run to decide on findings: without any tool. Findings
 * are text from the web, and a run that cannot write Knowledge, ask another
 * agent or fetch a page cannot be talked into doing so. This holds for the
 * agent as it is configured: a processor added later could hand tools back.
 *
 * The answer is a list of decisions, not a chat message, so the processors
 * that shape the concierge's chat messages are left out.
 */
export const DECISION_RUN = {
	activeTools: [] as string[],
	toolChoice: 'none' as const,
	maxSteps: 1,
	outputProcessors: [],
}

export interface HandedOver {
	/** Discord took the message about these findings. */
	told: string[]
	/** The concierge decided the trip need not hear about these. */
	skipped: string[]
	/** Nothing usable was decided about these, or their message did not reach Discord. */
	failed: string[]
	/** Discord refused the message and the claim could not be taken back, so these are not offered again. */
	stranded: string[]
	/** Told, but the trip's conversation could not take the message in. */
	forgotten: string[]
}

/** Discord takes at most 2000 characters, and the finding's link of up to 500 is added to the message. */
const MESSAGE_LENGTH = 1400

/**
 * How long Discord gets for one message. The adapter sets no limit of its own,
 * and a run that waits on a post for longer than it holds its watch would
 * still be posting after another run took over.
 */
export const POST_TIME_MS = 30_000

class PostTimedOut extends Error {}

/** The post, or `PostTimedOut` when it took too long. The post itself cannot be called back. */
async function intime(posting: Promise<unknown>): Promise<void> {
	let timer: ReturnType<typeof setTimeout> | undefined
	// A post that fails after it was given up on has nobody left to tell.
	posting.catch(() => {})
	try {
		await Promise.race([
			posting,
			new Promise((_, reject) => {
				timer = setTimeout(() => reject(new PostTimedOut('Discord did not answer in time')), POST_TIME_MS)
			}),
		])
	}
	finally {
		clearTimeout(timer)
	}
}

/**
 * Hand findings over one by one. Each finding gets its own decision and its
 * own message, and Discord's answer to that message is what makes it told, so
 * a finding is never counted on the strength of another message.
 */
export async function handOver<F extends Found>(findings: F[], { decide, post, remember, claim, unclaim, settle }: Handover<F>): Promise<HandedOver> {
	const result: HandedOver = {
		told: [],
		skipped: [],
		failed: [],
		stranded: [],
		forgotten: [],
	}
	const keys = [
		...new Set(findings.map(finding => finding.key)),
	]
	const open = keys.map(key => findings.find(finding => finding.key === key)!)
	let decisions: Decision[]
	try {
		decisions = await decide(open)
	}
	catch {
		return { ...result, failed: keys }
	}

	for (const key of keys) {
		const messages = new Set(decisions.filter(decision => decision.key === key).map(decision => decision.message.trim()))
		// No decision, or two that disagree, is not a decision. Neither is a message
		// Discord would cut off: its link or a caveat could be the part that goes.
		const [message] = messages
		const { url } = open.find(finding => finding.key === key)!
		// The concierge writes no links. A message with one is how web text would
		// carry something out, and telling one link from another by pattern is guesswork.
		const hasLink = /:\/\/|\]\(|www\./i.test(message ?? '')
		if (messages.size !== 1 || message.length > MESSAGE_LENGTH || hasLink) {
			result.failed.push(key)
			continue
		}
		if (message === '') {
			result.skipped.push(key)
			continue
		}
		const text = url
			? `${message}\n${url}`
			: message
		// Claimed before the post, so a crash right after Discord took the message cannot post it again.
		if (claim && !await claim(key).catch(() => false)) {
			result.failed.push(key)
			continue
		}
		try {
			await intime(post(text))
		}
		catch (error) {
			// Discord may still take a message it was slow on. The claim stays, so it is
			// never posted twice: better one warning that may be missing than the same one again.
			if (error instanceof PostTimedOut) {
				result.stranded.push(key)
				continue
			}
			// Without the claim taken back the finding would never be offered again, so try more than once.
			let back = !unclaim
			for (let attempt = 0; !back && attempt < 3; attempt++)
				back = await unclaim!(key).then(() => true, () => false)
			;(back ? result.failed : result.stranded).push(key)
			continue
		}
		result.told.push(key)
		// The trip has the message whether or not what follows works.
		await settle?.(key).catch(() => {})
		await remember(text).catch(() => result.forgotten.push(key))
	}
	return result
}
