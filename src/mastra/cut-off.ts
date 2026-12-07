/** What a conversation needs to be told it was cut off. */
interface Postable {
	id: string
	post: (text: string) => Promise<unknown>
}

/** Words of this code only, posted when a deploy stops the server mid-answer. */
export const CUT_OFF = 'I am being restarted for an update, and what I was working on here stopped with it. Send "go on" in a minute and I will pick it up again.'

// Conversations with a run or a background job going, and how many in each. One map per process, however often this module is loaded.
const shared = globalThis as { [key: symbol]: Map<string, { thread: Postable, count: number }> | undefined }
const KEY = Symbol.for('travel-helpers.busy-conversations')
const busy = shared[KEY] ??= new Map()

/** Marks a conversation as having work going until the returned function is called. */
export function working(thread: Postable): () => void {
	const entry = busy.get(thread.id) ?? { thread, count: 0 }
	entry.count++
	busy.set(thread.id, entry)
	let done = false
	return () => {
		if (done)
			return
		done = true
		entry.count--
		if (entry.count === 0 && busy.get(thread.id) === entry)
			busy.delete(thread.id)
	}
}

/**
 * Tells every conversation with work going that it was cut off. Best effort:
 * the server's own shutdown does not wait for these posts. A deploy
 * stops the old server within seconds, and a run or a day plan stops with it:
 * without this the traveler waits for an answer that never comes.
 */
export async function tellCutOff(onError: (error: unknown) => void): Promise<number> {
	const threads = [
		...busy.values(),
	].map(entry => entry.thread)
	busy.clear()
	await Promise.all(threads.map(thread => thread.post(CUT_OFF).catch(onError)))
	return threads.length
}
