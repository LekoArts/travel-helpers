import type { HolidayOutput } from '$lib/schema'
import { form } from '$app/server'
import { geocodeLocation } from '$lib/mastra/geocoding'
import { getWeatherData } from '$lib/mastra/weather'
import { SingleStopSchema } from '$lib/schema'
import { mastra } from '$mastra'
import { error, invalid } from '@sveltejs/kit'
import { micromark } from 'micromark'

const holidaysAgent = mastra.getAgentById('holidays-agent')
const basicsAgent = mastra.getAgentById('basics-agent')

export const createSingleStop = form(SingleStopSchema, async (data) => {
	const start = new Date(data.startDate)
	const end = new Date(data.endDate)

	if (end < start) {
		invalid('End date must be after start date')
	}

	const [holidaysResult, basicsResult, weatherResult] = await Promise.allSettled([
		holidaysAgent.generate(
			`Start location: ${data.start}, Target location: ${data.destination}, Date range: ${data.startDate} to ${data.endDate}`,
		),
		basicsAgent.generate(`Start location: ${data.start}, Destination: ${data.destination}`),
		(async () => {
			const location = await geocodeLocation(data.destination)
			if (!location)
				return null
			return getWeatherData(location.latitude, location.longitude, data.startDate, data.endDate)
		})(),
	])

	if (holidaysResult.status === 'rejected') {
		error(500, `Failed to fetch holidays: ${holidaysResult.reason}`)
	}

	if (basicsResult.status === 'rejected') {
		error(500, `Failed to fetch basics: ${basicsResult.reason}`)
	}
	const basicsHtml = micromark(basicsResult.value.text)

	let weather = null
	if (weatherResult.status === 'fulfilled') {
		weather = weatherResult.value
	}
	else {
		console.warn('Weather data unavailable:', weatherResult.reason)
	}

	return {
		success: true,
		data: {
			holidays: holidaysResult.value.object as unknown as HolidayOutput,
			weather,
			basics: basicsHtml,
		},
	}
})
