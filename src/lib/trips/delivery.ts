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
}

export interface HandedOver {
	/** Discord took the message about these findings. */
	told: string[]
	/** The concierge decided the trip need not hear about these. */
	skipped: string[]
	/** Nothing was decided about these, or their message did not reach Discord. */
	failed: string[]
}

/** Discord cuts a message off at 2000 characters. */
const MESSAGE_LENGTH = 1800

/**
 * Hand findings over one by one. Each finding gets its own decision and its
 * own message, and Discord's answer to that message is what makes it told, so
 * a finding is never counted on the strength of another message.
 */
export async function handOver<F extends { key: string }>(findings: F[], { decide, post, remember }: Handover<F>): Promise<HandedOver> {
	const result: HandedOver = { told: [], skipped: [], failed: [] }
	let decisions: Decision[]
	try {
		decisions = await decide(findings)
	}
	catch {
		return {
			...result,
			failed: findings.map(finding => finding.key),
		}
	}

	for (const { key } of findings) {
		// A finding the concierge said nothing about was not decided on.
		const decision = decisions.find(candidate => candidate.key === key)
		if (!decision) {
			result.failed.push(key)
			continue
		}
		const message = decision.message.trim().slice(0, MESSAGE_LENGTH)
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
		// The trip has the message whether or not the conversation remembers it.
		await remember(message).catch(() => {})
	}
	return result
}
