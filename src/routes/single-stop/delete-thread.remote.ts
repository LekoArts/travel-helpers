import { command } from '$app/server'
import { mastra } from '$mastra'
import * as v from 'valibot'

export const deleteThread = command(v.pipe(v.string(), v.nonEmpty('Thread ID is required')), async (threadId) => {
	const holidaysAgent = mastra.getAgentById('holidays-agent')
	const memory = await holidaysAgent.getMemory()

	// Get the thread first to verify it exists
	const thread = await memory?.getThreadById({ threadId })
	
	if (!thread) {
		throw new Error('Thread not found')
	}

	// Get all messages in the thread and delete them
	const { messages } = await memory!.recall({
		threadId,
		resourceId: thread.resourceId,
		perPage: false, // Get all messages
	})

	if (messages.length > 0) {
		const messageIds = messages.map(msg => msg.id)
		await memory?.deleteMessages(messageIds)
	}

	// Note: There's no direct deleteThread method in Mastra's memory API
	// Deleting all messages effectively makes the thread empty
	// You could also directly delete from the database if needed

	return {
		success: true,
	}
})
