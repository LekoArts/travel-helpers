import { PUBLIC_RESOURCE_ID } from '$env/static/public'
import { mastra } from '$mastra'

export async function load({ params }: { params: { id: string } }) {
	const holidaysAgent = mastra.getAgentById('holidays-agent')
	const memory = await holidaysAgent.getMemory()

	const result = await memory?.listThreadsByResourceId({
		resourceId: PUBLIC_RESOURCE_ID,
		page: 0,
		perPage: 100,
		orderBy: { field: 'updatedAt', direction: 'DESC' },
	})

	const items = result?.threads.map(thread => ({
		id: thread.id,
		title: thread.title || 'Untitled Trip',
		url: `/single-stop/${thread.id}`,
	})) || []

	return {
		threadId: params.id,
		items,
	}
}
