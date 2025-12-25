import { z } from 'zod'

export const SingleStopRequiredSchema = z.object({
	start: z.string().nonempty('Start location is required'),
	destination: z.string().nonempty('Destination location is required'),
	startDate: z.iso.date().nonempty('Start date is required'),
	endDate: z.iso.date().nonempty('End date is required'),
	context: z.string().optional(),
})

export const SingleStopSchema = SingleStopRequiredSchema.extend({
	threadId: z.string().nonempty('Thread ID is required'),
})

export const HolidaysOutputSchema = z.object({
	start: z.array(z.object({
		date: z.iso.date(),
		name: z.string(),
	})),
	destination: z.array(z.object({
		date: z.iso.date(),
		name: z.string(),
	})),
})

export type HolidayOutput = z.infer<typeof HolidaysOutputSchema>

export const BasicsOutputSchema = z.object({
	currency: z.object({
		name: z.string(),
		symbol: z.string(),
	}),
	exchangeRate: z.string(),
	timezone: z.string(),
	timeDifference: z.string(),
	rest: z.string(),
})

export type BasicsOutput = z.infer<typeof BasicsOutputSchema>

export const FlightOutputSchema = z.object({
	airline: z.string(),
	departureAirport: z.string(),
	arrivalAirport: z.string(),
	departureIATA: z.string(),
	arrivalIATA: z.string(),
	departureTime: z.string(),
	arrivalTime: z.string(),
	duration: z.string(),
	priceEUR: z.string(),
})

export type FlightOutput = z.infer<typeof FlightOutputSchema>

/**
 * - Top 5 sightseeing spots with their names and a link to more information
- Top 5 local dishes with their names and a link to more information
- Top 5 photo spots with their names and a link to more information
- Top 5 viewpoints with their names and a link to more information
- Top 5 activities with their names and a link to more information
 */

const QuickFactItemSchema = z.object({
	name: z.string(),
	link: z.string(),
})

export const QuickFactsOutputSchema = z.object({
	sightseeing: z.array(QuickFactItemSchema).max(5),
	localDishes: z.array(QuickFactItemSchema).max(5),
	photoSpots: z.array(QuickFactItemSchema).max(5),
	viewpoints: z.array(QuickFactItemSchema).max(5),
	activities: z.array(QuickFactItemSchema).max(5),
})

export type QuickFactsOutput = z.infer<typeof QuickFactsOutputSchema>
