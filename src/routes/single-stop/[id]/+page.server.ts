import { RESOURCE_ID } from '$lib/constants'
import { mastra } from '$mastra'

export async function load({ params }: { params: { id: string } }) {
	const holidaysAgent = mastra.getAgentById('holidays-agent')
	const memory = await holidaysAgent.getMemory()

	const result = await memory?.listThreadsByResourceId({
		resourceId: RESOURCE_ID,
		page: 0,
		perPage: 100,
		orderBy: { field: 'updatedAt', direction: 'DESC' },
	})

	const items = result?.threads.map(thread => ({
		title: thread.title || 'Untitled Trip',
		url: `/single-stop/${thread.id}`,
	})) || []

	return {
		threadId: params.id,
		items,
	}
}
