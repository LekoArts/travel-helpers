import type { ChannelContext } from '@mastra/core/channels'
import type { Mastra } from '@mastra/core/mastra'
import type { RequestContext } from '@mastra/core/request-context'
import { working } from './cut-off'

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

/** A job started this soon after the last one ended continues its count: the concierge is still on the same question. */
export const SAME_WAIT_MS = 2 * 60_000

interface Watched {
	jobs: Set<Job>
	startedAt: number
	timers: ReturnType<typeof setTimeout>[]
}

// One set of timers per Discord thread, however many jobs run in it at once.
const watched = new Map<string, Watched>()
// When the last wait in a thread began and ended, so a job right after it counts on.
const lastWait = new Map<string, { startedAt: number, endedAt: number }>()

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
 * function is called. Jobs one after another for the same question (an
 * agent, then a plan, then the plan again) count as one wait. Outside a
 * channel conversation it does nothing.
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
		const now = Date.now()
		const before = lastWait.get(threadId)
		const started: Watched = {
			jobs: new Set(),
			startedAt: before && now - before.endedAt <= SAME_WAIT_MS
				? before.startedAt
				: now,
			timers: [],
		}
		const type = () => void thread.startTyping().catch(() => {})
		const post = () => {
			const minutes = Math.round((Date.now() - started.startedAt) / 60_000)
			thread.post(stillWorking([...started.jobs], minutes)).catch(error => logger.warn('A progress line could not be posted', { error }))
		}
		type()
		// The next line falls on the next whole step of the wait, counted from its start.
		const sinceStart = now - started.startedAt
		const firstIn = UPDATE_EVERY_MS - sinceStart % UPDATE_EVERY_MS
		started.timers.push(
			setInterval(type, TYPING_EVERY_MS),
			setTimeout(() => {
				post()
				started.timers.push(setInterval(post, UPDATE_EVERY_MS))
			}, firstIn),
		)
		watched.set(threadId, started)
		entry = started
	}
	entry.jobs.add(job)
	const stillGoing = working({
		id: threadId,
		post: text => thread.post(text),
	})

	const held = entry
	return () => {
		stillGoing()
		held.jobs.delete(job)
		if (held.jobs.size > 0 || watched.get(threadId) !== held)
			return
		held.timers.forEach(timer => clearTimeout(timer))
		watched.delete(threadId)
		const now = Date.now()
		for (const [id, wait] of lastWait) {
			if (now - wait.endedAt > SAME_WAIT_MS)
				lastWait.delete(id)
		}
		lastWait.set(threadId, { startedAt: held.startedAt, endedAt: now })
	}
}
