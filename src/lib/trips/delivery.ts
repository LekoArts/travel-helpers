/** What the concierge decided about one finding. An empty message means: do not tell the trip. */
export interface Decision {
	key: string
	message: string
}

export interface Handover<F extends { key: string }> {
	/** Ask the concierge which findings the trip should hear about, and in what words. */
	decide: (findings: F[]) => Promise<Decision[]>
	/** Post one message in the trip's Discord post. Throws when Discord did not take it. */
	post: (message: string) => Promise<unknown>
	/** Put a posted message into the trip's conversation, so the concierge knows it when someone answers. */
	remember: (message: string) => Promise<unknown>
	/** Record a finding as told as soon as Discord took its message, so a crash later in the batch does not post it again. */
	settle?: (key: string) => Promise<unknown>
}

export interface HandedOver {
	/** Discord took the message about these findings. */
	told: string[]
	/** The concierge decided the trip need not hear about these. */
	skipped: string[]
	/** Nothing usable was decided about these, or their message did not reach Discord. */
	failed: string[]
	/** Told, but the trip's conversation could not take the message in. */
	forgotten: string[]
}

/** Discord takes at most 2000 characters. */
export const MESSAGE_LENGTH = 1800

/**
 * Hand findings over one by one. Each finding gets its own decision and its
 * own message, and Discord's answer to that message is what makes it told, so
 * a finding is never counted on the strength of another message.
 */
export async function handOver<F extends { key: string }>(findings: F[], { decide, post, remember, settle }: Handover<F>): Promise<HandedOver> {
	const result: HandedOver = {
		told: [],
		skipped: [],
		failed: [],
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
		if (messages.size !== 1 || message.length > MESSAGE_LENGTH) {
			result.failed.push(key)
			continue
		}
		if (message === '') {
			result.skipped.push(key)
			continue
		}
		try {
			await post(message)
		}
		catch {
			result.failed.push(key)
			continue
		}
		result.told.push(key)
		// The trip has the message whether or not what follows works.
		await settle?.(key).catch(() => {})
		await remember(message).catch(() => result.forgotten.push(key))
	}
	return result
}
