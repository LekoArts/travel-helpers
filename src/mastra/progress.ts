import type { ChannelContext } from '@mastra/core/channels'
import type { Mastra } from '@mastra/core/mastra'
import type { RequestContext } from '@mastra/core/request-context'

/** Discord shows "typing…" for about 10 seconds after each call. */
const TYPING_EVERY_MS = 8_000
/** The concierge's own first line covers the first minutes. After that, a line from code now and then. */
export const UPDATE_EVERY_MS = 4 * 60_000

/** Something long the concierge waits on, as the travelers would name it. */
export interface Job {
	/** `transport is researching`, `the day plan is being worked out`. */
	what: string
	/** `3–5 minutes`. */
	usually: string
}

interface Watched {
	jobs: Set<Job>
	startedAt: number
	timers: ReturnType<typeof setInterval>[]
}

// One set of timers per Discord thread, however many jobs run in it at once.
const watched = new Map<string, Watched>()

/** `transport is researching and the day plan is being worked out`. */
function listed(jobs: Job[]): string {
	const whats = jobs.map(job => job.what)
	return whats.length < 2
		? whats.join('')
		: `${whats.slice(0, -1).join(', ')} and ${whats.at(-1)}`
}

/** The line code posts while jobs run. Words of this code only: nothing a model or the web wrote. */
export function stillWorking(jobs: Job[], minutes: number): string {
	const usually = jobs.length === 1
		? `, usually ${jobs[0].usually}`
		: ''
	return `Still on it: ${listed(jobs)} (${minutes} min so far${usually}).`
}

/**
 * While a specialist or a plan works in the background, the concierge's run
 * has ended and Discord shows nothing. This keeps "typing…" on in the
 * conversation and posts a short line every few minutes, until the returned
 * function is called. Outside a channel conversation it does nothing.
 */
export function keepPosted(mastra: Pick<Mastra, 'getAgent' | 'getLogger'>, requestContext: RequestContext | undefined, job: Job): () => void {
	const threadId = (requestContext?.get('channel') as ChannelContext | undefined)?.threadId
	const thread = threadId
		? mastra.getAgent('concierge').getChannels()?.sdk?.thread(threadId)
		: undefined
	if (!threadId || !thread)
		return () => {}
	const logger = mastra.getLogger()

	let entry = watched.get(threadId)
	if (!entry) {
		const started: Watched = {
			jobs: new Set(),
			startedAt: Date.now(),
			timers: [],
		}
		const type = () => void thread.startTyping().catch(() => {})
		type()
		started.timers.push(
			setInterval(type, TYPING_EVERY_MS),
			setInterval(() => {
				const minutes = Math.round((Date.now() - started.startedAt) / 60_000)
				thread.post(stillWorking([...started.jobs], minutes)).catch(error => logger.warn('A progress line could not be posted', { error }))
			}, UPDATE_EVERY_MS),
		)
		watched.set(threadId, started)
		entry = started
	}
	entry.jobs.add(job)

	const held = entry
	return () => {
		held.jobs.delete(job)
		if (held.jobs.size > 0 || watched.get(threadId) !== held)
			return
		held.timers.forEach(clearInterval)
		watched.delete(threadId)
	}
}
