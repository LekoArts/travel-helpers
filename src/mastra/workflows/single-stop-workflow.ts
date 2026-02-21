import { createStep, createWorkflow } from '@mastra/core/workflows'
import { micromark } from 'micromark'
import { z } from 'zod'
import { geocodeLocation } from '../../lib/mastra/geocoding'
import { getWeatherData } from '../../lib/mastra/weather'
import { BasicsOutputSchema, FlightOutputSchema, HolidaysOutputSchema, QuickFactsOutputSchema, SingleStopSchema } from '../../lib/schema'

const workflowInputSchema = SingleStopSchema

const holidaysStep = createStep({
	id: 'holidays',
	inputSchema: workflowInputSchema,
	outputSchema: z.object({ holidays: HolidaysOutputSchema }),
	execute: async ({ inputData, mastra }) => {
		const agent = mastra.getAgentById('holidays-agent')
		const result = await agent.generate(
			`Start location: ${inputData.start}, Destination location: ${inputData.destination}, Date range: ${inputData.startDate} to ${inputData.endDate}`,
			{ structuredOutput: { schema: HolidaysOutputSchema } },
		)
		return { holidays: result.object }
	},
})

const basicsStep = createStep({
	id: 'basics',
	inputSchema: workflowInputSchema,
	outputSchema: z.object({ basics: BasicsOutputSchema }),
	execute: async ({ inputData, mastra }) => {
        const agent = mastra.getAgentById('basics-agent')
        const result = await agent.generate(
            `Start location: ${inputData.start}, Destination: ${inputData.destination}`,
            { structuredOutput: { schema: BasicsOutputSchema } },
        )
		return {
			basics: {
				...result.object,
				rest: result.object?.rest ? micromark(result.object.rest) : 'Not available.',
			},
		}
	},
})

const weatherStep = createStep({
	id: 'weather',
	inputSchema: workflowInputSchema,
	outputSchema: z.object({ weather: z.any().nullable() }),
	execute: async ({ inputData }) => {
		try {
			const location = await geocodeLocation(inputData.destination)
			if (!location)
				return { weather: null }
			const weather = await getWeatherData(location.latitude, location.longitude, inputData.startDate, inputData.endDate)
			return { weather }
		}
		catch (err) {
			console.warn('Weather data unavailable:', err)
			return { weather: null }
		}
	},
})

const flightStep = createStep({
	id: 'flight',
	inputSchema: workflowInputSchema,
	outputSchema: z.object({ flight: FlightOutputSchema }),
	execute: async ({ inputData, mastra }) => {
		const agent = mastra.getAgentById('flight-agent')
		const result = await agent.generate(
			`Start location: ${inputData.start}, Destination location: ${inputData.destination}, Date range: ${inputData.startDate} to ${inputData.endDate}`,
			{ structuredOutput: { schema: FlightOutputSchema } },
		)
		return { flight: result.object }
	},
})

const quickFactsStep = createStep({
	id: 'quickFacts',
	inputSchema: workflowInputSchema,
	outputSchema: z.object({ quickFacts: QuickFactsOutputSchema }),
	execute: async ({ inputData, mastra }) => {
		const agent = mastra.getAgentById('quick-facts-agent')
		const result = await agent.generate(
			`Destination: ${inputData.destination}`,
			{ structuredOutput: { schema: QuickFactsOutputSchema } },
		)
		return { quickFacts: result.object }
	},
})

const researchStep = createStep({
	id: 'research',
	inputSchema: workflowInputSchema,
	outputSchema: z.object({ research: z.string() }),
	execute: async ({ inputData, mastra }) => {
		const agent = mastra.getAgentById('research-agent')
		const result = await agent.generate(
			`Destination: ${inputData.destination}, Travel dates: ${inputData.startDate} to ${inputData.endDate}, Additional questions: ${inputData.context ?? 'None'}`,
		)
		return { research: result.text ? micromark(result.text) : 'Not available.' }
	},
})

const resultSchema = z.object({
	holidays: HolidaysOutputSchema,
	weather: z.any().nullable(),
	basics: BasicsOutputSchema,
	flight: FlightOutputSchema,
	quickFacts: QuickFactsOutputSchema,
	research: z.string(),
})

const assembleStep = createStep({
	id: 'assemble',
	inputSchema: z.object({
		holidays: z.object({ holidays: HolidaysOutputSchema }),
		basics: z.object({ basics: BasicsOutputSchema }),
		weather: z.object({ weather: z.any().nullable() }),
		flight: z.object({ flight: FlightOutputSchema }),
		quickFacts: z.object({ quickFacts: QuickFactsOutputSchema }),
		research: z.object({ research: z.string() }),
	}),
	outputSchema: resultSchema,
	execute: async ({ inputData }) => {
		return {
			holidays: inputData.holidays.holidays,
			weather: inputData.weather.weather,
			basics: inputData.basics.basics,
			flight: inputData.flight.flight,
			quickFacts: inputData.quickFacts.quickFacts,
			research: inputData.research.research,
		}
	},
})

export const singleStopWorkflow = createWorkflow({
	id: 'single-stop-workflow',
	inputSchema: workflowInputSchema,
	outputSchema: resultSchema,
})
	.parallel([holidaysStep, basicsStep, weatherStep, flightStep, quickFactsStep, researchStep])
	.then(assembleStep)
	.commit()
