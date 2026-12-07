import { RequestContext } from '@mastra/core/request-context'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CUT_OFF, tellCutOff } from '../cut-off'
import { keepPosted, SAME_WAIT_MS, stillWorking, UPDATE_EVERY_MS } from '../progress'

function discordThread() {
	const thread = {
		typing: 0,
		posted: [] as string[],
		startTyping: async () => {
			thread.typing++
		},
		post: async (message: string) => {
			thread.posted.push(message)
		},
	}
	const asked: string[] = []
	const mastra = {
		getAgent: () => ({
			getChannels: () => ({
				sdk: {
					thread: (id: string) => {
						asked.push(id)
						return thread
					},
				},
			}),
		}),
		getLogger: () => ({
			warn: () => {},
		}),
	} as unknown as Parameters<typeof keepPosted>[0]
	return { thread, mastra, asked }
}

// Each test its own conversation: a wait is remembered per conversation.
let conversations = 0
function inChannel(threadId = `discord:g:c:t${++conversations}`) {
	const context = new RequestContext()
	context.set('channel', {
		platform: 'discord',
		eventType: 'message',
		threadId,
		userId: 'u',
	})
	return context
}

const transport = { what: 'transport is working on it', usually: '3–5 minutes' }
const plan = { what: 'the day plan is being worked out', usually: 'about 10 minutes' }

describe('keeping a conversation posted while a job runs', () => {
	beforeEach(() => {
		vi.useFakeTimers()
	})
	afterEach(() => {
		vi.useRealTimers()
	})

	it('types at once, says nothing before the first few minutes, then one line each time', async () => {
		const { thread, mastra, asked } = discordThread()
		const stop = keepPosted(mastra, inChannel(), transport)

		expect(asked).toEqual([
			expect.stringMatching(/^discord:g:c:t\d+$/),
		])
		expect(thread.typing).toBe(1)
		await vi.advanceTimersByTimeAsync(UPDATE_EVERY_MS - 1)
		expect(thread.posted).toEqual([])
		expect(thread.typing).toBeGreaterThan(20)

		await vi.advanceTimersByTimeAsync(1)
		expect(thread.posted).toEqual(['Still on it: transport is working on it (4 min so far, usually 3–5 minutes).'])

		stop()
		const typed = thread.typing
		await vi.advanceTimersByTimeAsync(UPDATE_EVERY_MS * 2)
		expect(thread.posted).toHaveLength(1)
		expect(thread.typing).toBe(typed)
	})

	it('posts one line for two jobs in the same conversation, and keeps going until both are done', async () => {
		const { thread, mastra } = discordThread()
		const here = inChannel()
		const stopTransport = keepPosted(mastra, here, transport)
		const stopPlan = keepPosted(mastra, here, plan)

		await vi.advanceTimersByTimeAsync(UPDATE_EVERY_MS)
		expect(thread.posted).toEqual(['Still on it: transport is working on it and the day plan is being worked out (4 min so far).'])

		stopTransport()
		await vi.advanceTimersByTimeAsync(UPDATE_EVERY_MS)
		expect(thread.posted.at(-1)).toBe('Still on it: the day plan is being worked out (8 min so far, usually about 10 minutes).')

		stopPlan()
		await vi.advanceTimersByTimeAsync(UPDATE_EVERY_MS)
		expect(thread.posted).toHaveLength(2)
	})

	it('counts a job right after another as the same wait, and a later one afresh', async () => {
		const { thread, mastra } = discordThread()
		const here = inChannel()
		// Transport for 3 minutes, then a plan that fails after 4.5, then the plan again.
		const stopTransport = keepPosted(mastra, here, transport)
		await vi.advanceTimersByTimeAsync(3 * 60_000)
		stopTransport()
		await vi.advanceTimersByTimeAsync(20_000)
		const stopPlan = keepPosted(mastra, here, plan)
		await vi.advanceTimersByTimeAsync(40_000)
		expect(thread.posted).toEqual(['Still on it: the day plan is being worked out (4 min so far, usually about 10 minutes).'])
		await vi.advanceTimersByTimeAsync(3.5 * 60_000)
		stopPlan()
		await vi.advanceTimersByTimeAsync(15_000)
		const stopAgain = keepPosted(mastra, here, plan)
		await vi.advanceTimersByTimeAsync(4 * 60_000)
		stopAgain()
		expect(thread.posted.slice(1)).toEqual(['Still on it: the day plan is being worked out (8 min so far, usually about 10 minutes).'])

		await vi.advanceTimersByTimeAsync(SAME_WAIT_MS + 1)
		const stopLater = keepPosted(mastra, here, transport)
		await vi.advanceTimersByTimeAsync(UPDATE_EVERY_MS)
		stopLater()
		expect(thread.posted.at(-1)).toBe('Still on it: transport is working on it (4 min so far, usually 3–5 minutes).')
	})

	it('does nothing outside a channel conversation', async () => {
		const { thread, mastra } = discordThread()
		const stop = keepPosted(mastra, new RequestContext(), transport)

		await vi.advanceTimersByTimeAsync(UPDATE_EVERY_MS)
		stop()
		expect(thread.typing).toBe(0)
		expect(thread.posted).toEqual([])
	})

	it('names several jobs in one sentence', () => {
		expect(stillWorking([
			transport,
			plan,
			{ what: 'food is working on it', usually: '' },
		], 5))
			.toBe('Still on it: transport is working on it, the day plan is being worked out and food is working on it (5 min so far).')
	})
})

describe('a background job and a restart', () => {
	it('counts as work going in its conversation until it ends', async () => {
		const { thread, mastra } = discordThread()
		const stop = keepPosted(mastra, inChannel(), transport)

		expect(await tellCutOff(() => {})).toBe(1)
		expect(thread.posted).toEqual([CUT_OFF])

		stop()
		expect(await tellCutOff(() => {})).toBe(0)
	})
})
