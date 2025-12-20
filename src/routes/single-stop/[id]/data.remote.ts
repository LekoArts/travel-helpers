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

	const msg = `Current location: ${data.current}, Target location: ${data.destination}, Date range: ${data.startDate} to ${data.endDate}`

	const holidaysResult = await holidaysAgent.generate(msg)
	const basicsResult = await basicsAgent.generate(`Current location: ${data.current}, Destination: ${data.destination}`)
	const basicsHtml = micromark(basicsResult.text)

	let weather = null
	try {
		const location = await geocodeLocation(data.destination)
		if (location) {
			weather = await getWeatherData(location.latitude, location.longitude, data.startDate, data.endDate)
		}
	}
	catch (err) {
		error(err instanceof Error ? 500 : 400, err instanceof Error ? err.message : 'Unknown error while fetching weather data')
	}

	return {
		success: true,
		data: {
			holidays: holidaysResult.object as unknown as HolidayOutput,
			weather,
			basics: basicsHtml,
		},
	}
})
