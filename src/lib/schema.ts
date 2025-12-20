import { z } from 'zod'

export const SingleStopRequiredSchema = z.object({
	current: z.string().nonempty('Current location is required'),
	destination: z.string().nonempty('Destination location is required'),
	startDate: z.iso.date().nonempty('Start date is required'),
	endDate: z.iso.date().nonempty('End date is required'),
	context: z.string().optional(),
})

export const SingleStopSchema = SingleStopRequiredSchema.extend({
	threadId: z.string().nonempty('Thread ID is required'),
})

export const HolidaysOutputSchema = z.object({
	current: z.array(z.object({
		date: z.iso.date(),
		name: z.string(),
	})),
	destination: z.array(z.object({
		date: z.iso.date(),
		name: z.string(),
	})),
})

export type HolidayOutput = z.infer<typeof HolidaysOutputSchema>
