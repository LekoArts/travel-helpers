import { mastra } from '$mastra'
import { SINGLE_STOP_RESOURCE_ID } from './constants'

export async function load({ params }: { params: { id: string } }) {
	const holidaysAgent = mastra.getAgentById('holidays-agent')
	const memory = await holidaysAgent.getMemory()

	const result = await memory?.listThreadsByResourceId({
		resourceId: SINGLE_STOP_RESOURCE_ID,
		page: 0,
		perPage: 100,
		orderBy: { field: 'updatedAt', direction: 'DESC' },
	})

	const items = result?.threads.map(thread => ({
		id: thread.id,
		title: thread.title || 'Untitled Trip',
		url: `/single-stop/${thread.id}`,
	})) || []

	// Load existing thread data if not creating new
	let threadData = null
	if (params.id !== 'new') {
		const thread = await memory?.getThreadById({ threadId: params.id })
		if (thread) {
			const { messages } = await memory?.recall({
				threadId: params.id,
				resourceId: SINGLE_STOP_RESOURCE_ID,
				perPage: false, // Fetch all messages
			}) || { messages: [] }

			threadData = {
				metadata: thread.metadata,
				messages,
			}
		}
	}

	return {
		threadId: params.id,
		items,
		threadData,
	}
}
