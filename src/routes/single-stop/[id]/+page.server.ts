import { geocodeLocation } from '$lib/mastra/geocoding'
import { getWeatherInsights } from '$lib/mastra/weather'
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
	let weatherInsights = null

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

			// Fetch weather insights if we have location and date data
			const metadata = thread.metadata as {
				target?: string
				startDate?: string
				endDate?: string
			} | undefined

			if (metadata?.target && metadata?.startDate && metadata?.endDate) {
				try {
					const location = await geocodeLocation(metadata.target)
					if (location) {
						weatherInsights = await getWeatherInsights(
							location.latitude,
							location.longitude,
							metadata.startDate,
							metadata.endDate,
						)
					}
				}
				catch (error) {
					console.error('Failed to fetch weather insights:', error)
					// Don't fail the page load, just log the error
				}
			}
		}
	}

	return {
		threadId: params.id,
		items,
		threadData,
		weatherInsights,
	}
}
