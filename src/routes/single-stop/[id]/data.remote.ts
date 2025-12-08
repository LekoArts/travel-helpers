import { form, query } from '$app/server'
import { mastra } from '$mastra'
import { error, redirect } from '@sveltejs/kit'
import * as v from 'valibot'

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

export const createSingleStop = form()
