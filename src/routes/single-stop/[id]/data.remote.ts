import type { BasicsOutput, HolidayOutput } from '$lib/schema'
import { form } from '$app/server'
import { geocodeLocation } from '$lib/mastra/geocoding'
import { getWeatherData } from '$lib/mastra/weather'
import { SingleStopSchema } from '$lib/schema'
import { upsertTrip } from '$lib/server/db/trips'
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

	let weather = null
	if (weatherResult.status === 'fulfilled') {
		weather = weatherResult.value
	}
	else {
		console.warn('Weather data unavailable:', weatherResult.reason)
	}

	const basicsStructuredOutput = basicsResult.value.object as unknown as BasicsOutput

	const basics: BasicsOutput = {
		...basicsStructuredOutput,
		rest: micromark(basicsStructuredOutput.rest),
	}

	const resultData = {
		holidays: holidaysResult.value.object as unknown as HolidayOutput,
		weather,
		basics,
	}

	try {
		await upsertTrip(
			{
				threadId: data.threadId,
				start: data.start,
				destination: data.destination,
				startDate: data.startDate,
				endDate: data.endDate,
				context: data.context,
			},
			resultData,
		)
	}
	catch (dbError) {
		console.warn('Failed to save trip to database:', dbError)
		// Continue anyway - user experience first
	}

	return {
		success: true,
		data: resultData,
	}
})
