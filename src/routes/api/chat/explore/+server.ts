import type { RequestHandler } from './$types'
import { handleChatStream } from '@mastra/ai-sdk'
import { toAISdkV5Messages } from '@mastra/ai-sdk/ui'
import { createUIMessageStreamResponse } from 'ai'
import { mastra } from '../../../../mastra'

const THREAD_ID = 'explore-user-id'
const RESOURCE_ID = 'explore-chat'

export const POST: RequestHandler = async ({ request }) => {
	const params = await request.json()
	const stream = await handleChatStream({
		mastra,
		agentId: 'explore-agent',
		params: {
			...params,
			memory: {
				...params.memory,
				thread: THREAD_ID,
				resource: RESOURCE_ID,
			},
		},
	})

	return createUIMessageStreamResponse({ stream })
}

export const GET: RequestHandler = async () => {
	const memory = await mastra.getAgentById('explore-agent').getMemory()
	let response = null

	try {
		response = await memory?.recall({
			threadId: THREAD_ID,
			resourceId: RESOURCE_ID,
		})
	}
	catch {
		// Do nothing
	}

	const uiMessages = toAISdkV5Messages(response?.messages || [])

	return Response.json(uiMessages)
}
