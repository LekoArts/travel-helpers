import { form } from '$app/server'
import { updateMemoryThread } from '$lib/mastra/apis'
import { geocodeLocation } from '$lib/mastra/geocoding'
import { getWeatherData } from '$lib/mastra/weather'
import { SingleTripSchema } from '$lib/schema'
import { mastra } from '$mastra'
import { invalid } from '@sveltejs/kit'
import { SINGLE_STOP_RESOURCE_ID } from './constants'

const holidaysAgent = mastra.getAgentById('holidays-agent')

export const createSingleTrip = form(SingleTripSchema, async (data) => {
	const start = new Date(data.startDate)
	const end = new Date(data.endDate)

	if (end < start) {
		invalid('End date must be after start date')
	}

	const memory = await holidaysAgent.getMemory()
	const thread = await memory?.getThreadById({ threadId: data.threadId })

	const threadMetadata = {
		current: data.current,
		target: data.destination,
		startDate: data.startDate,
		endDate: data.endDate,
		context: data.context,
	}

	if (!thread) {
		// Create new thread with metadata
		await memory?.createThread({
			threadId: data.threadId,
			resourceId: SINGLE_STOP_RESOURCE_ID,
			title: data.destination,
			metadata: threadMetadata,
		})
	}
	else {
		// Update existing thread metadata
		await updateMemoryThread(data.threadId, 'holidays-agent', {
			title: data.destination,
			metadata: threadMetadata,
		})
	}

	const dateRange = `${data.startDate} to ${data.endDate}`
	const result = await holidaysAgent.generate(
		`Current location: ${data.current}, Target location: ${data.destination}, Date range: ${dateRange}${data.context ? `, Additional context: ${data.context}` : ''}`,
		{
			memory: {
				thread: data.threadId,
				resource: SINGLE_STOP_RESOURCE_ID,
			},
		},
	)

	let weather = null
	try {
		const location = await geocodeLocation(data.destination)
		if (location) {
			weather = await getWeatherData(location.latitude, location.longitude, data.startDate, data.endDate)
		}
	}
	catch (error) {
		console.error('Error fetching weather insights:', error)
	}

	return {
		success: true,
		data: {
			text: result.text,
			weather,
		},
	}
})
