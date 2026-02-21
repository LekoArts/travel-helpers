import { form } from '$app/server'
import { SingleStopSchema } from '$lib/schema'
import { upsertTrip } from '$lib/server/db/trips'
import { mastra } from '$mastra'
import { error, invalid } from '@sveltejs/kit'

export const createSingleStop = form(SingleStopSchema, async (data) => {
	const start = new Date(data.startDate)
	const end = new Date(data.endDate)

	if (end < start) {
		invalid('End date must be after start date')
	}

	const workflow = mastra.getWorkflowById('single-stop-workflow')
	const run = await workflow.createRun()
	const result = await run.start({ inputData: data })

	if (result.status !== 'success') {
		error(500, `Workflow failed: ${result.status === 'failed' ? result.error.message : result.status}`)
	}

	const resultData = result.result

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
	}

	return {
		success: true,
		data: resultData,
	}
})
