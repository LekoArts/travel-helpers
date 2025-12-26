import type { BasicsOutput, FlightOutput, HolidayOutput, QuickFactsOutput } from '$lib/schema'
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
const flightAgent = mastra.getAgentById('flight-agent')
const quickFactsAgent = mastra.getAgentById('quick-facts-agent')
const researchAgent = mastra.getAgentById('research-agent')

export const createSingleStop = form(SingleStopSchema, async (data) => {
	const start = new Date(data.startDate)
	const end = new Date(data.endDate)

	if (end < start) {
		invalid('End date must be after start date')
	}

	const [holidaysResult, basicsResult, weatherResult, flightsResult, quickFactsResult, researchResult] = await Promise.allSettled([
		holidaysAgent.generate(
			`Start location: ${data.start}, Destination location: ${data.destination}, Date range: ${data.startDate} to ${data.endDate}`,
		),
		basicsAgent.generate(`Destination: ${data.destination}`),
		(async () => {
			const location = await geocodeLocation(data.destination)
			if (!location)
				return null
			return getWeatherData(location.latitude, location.longitude, data.startDate, data.endDate)
		})(),
		flightAgent.generate(
			`Start location: ${data.start}, Destination location: ${data.destination}, Date range: ${data.startDate} to ${data.endDate}`,
		),
		quickFactsAgent.generate(`Destination: ${data.destination}`),
		researchAgent.generate(`Destination: ${data.destination}, Travel dates: ${data.startDate} to ${data.endDate}, Additional questions: ${data.context ?? 'None'}`),
	])

	if (holidaysResult.status === 'rejected') {
		error(500, `Failed to fetch holidays: ${holidaysResult.reason}`)
	}

	if (basicsResult.status === 'rejected') {
		error(500, `Failed to fetch basics: ${basicsResult.reason}`)
	}

	if (flightsResult.status === 'rejected') {
		error(500, `Failed to fetch flights: ${flightsResult.reason}`)
	}

	if (quickFactsResult.status === 'rejected') {
		error(500, `Failed to fetch quick facts: ${quickFactsResult.reason}`)
	}

	if (researchResult.status === 'rejected') {
		error(500, `Failed to fetch research: ${researchResult.reason}`)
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
		rest: basicsStructuredOutput?.rest ? micromark(basicsStructuredOutput.rest) : 'Not available.',
	}

	const resultData = {
		holidays: holidaysResult.value.object as unknown as HolidayOutput,
		weather,
		basics,
		flight: flightsResult.value.object as unknown as FlightOutput,
		quickFacts: quickFactsResult.value.object as unknown as QuickFactsOutput,
		research: researchResult.value.text ? micromark(researchResult.value.text) : 'Not available.',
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
