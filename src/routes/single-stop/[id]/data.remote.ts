import { form, query } from '$app/server'
import { updateMemoryThread } from '$lib/mastra/apis'
import { mastra } from '$mastra'
import { invalid } from '@sveltejs/kit'
import * as v from 'valibot'
import { SINGLE_STOP_RESOURCE_ID } from './constants'

const holidaysAgent = mastra.getAgentById('holidays-agent')

const HolidaysAgentSchema = v.required(
	v.object({
		current: v.string(),
		target: v.string(),
		date: v.string(),
	}),
)

export const getHolidaysAgent = query(HolidaysAgentSchema, async ({ current, target, date }) => {
	const result = await holidaysAgent.generate([
		`Current location: ${current}, Target location: ${target}, Date range: ${date}`,
	])

	return result
})

const SingleTripSchema = v.object({
	threadId: v.pipe(v.string(), v.nonEmpty('Thread ID is required')),
	current: v.pipe(v.string(), v.nonEmpty('Current location is required')),
	target: v.pipe(v.string(), v.nonEmpty('Target location is required')),
	startDate: v.pipe(
		v.string(),
		v.nonEmpty('Start date is required'),
		v.isoDate('Invalid start date format'),
	),
	endDate: v.pipe(
		v.string(),
		v.nonEmpty('End date is required'),
		v.isoDate('Invalid end date format'),
	),
	context: v.optional(v.string()),
})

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
		target: data.target,
		startDate: data.startDate,
		endDate: data.endDate,
		context: data.context,
	}

	if (!thread) {
		// Create new thread with metadata
		await memory?.createThread({
			threadId: data.threadId,
			resourceId: SINGLE_STOP_RESOURCE_ID,
			title: data.target,
			metadata: threadMetadata,
		})
	}
	else {
		// Update existing thread metadata
		await updateMemoryThread(data.threadId, 'holidays-agent', {
			title: data.target,
			metadata: threadMetadata,
		})
	}

	const dateRange = `${data.startDate} to ${data.endDate}`
	const result = await holidaysAgent.generate(
		`Current location: ${data.current}, Target location: ${data.target}, Date range: ${dateRange}${data.context ? `, Additional context: ${data.context}` : ''}`,
		{
			memory: {
				thread: data.threadId,
				resource: SINGLE_STOP_RESOURCE_ID,
			},
		},
	)

	return {
		success: true,
		text: result.text,
	}
})
