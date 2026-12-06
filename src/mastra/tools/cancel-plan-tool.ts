import { createTool } from '@mastra/core/tools'
import { z } from 'zod'
import { currentTraveler } from '../traveler'
import { PLAN_WORKFLOW } from '../workflows/plan-trip'
import { planOwner, runningPlans } from './plan-trip-tool'

/**
 * Stop the day plan that is being worked out for this conversation's trip.
 * Which plans it may stop comes from the signed traveler, not from the model.
 */
export const cancelPlanTool = createTool({
	id: 'cancel-plan-tool',
	description: 'Stop the day plan plan_trip is still working out for this trip, when a traveler asks to stop or cancel it. Takes nothing. Says how many plans it stopped; when none was running, there was nothing to stop.',
	inputSchema: z.object({}),
	execute: async (_input, { mastra, requestContext }) => {
		const traveler = requestContext && currentTraveler(requestContext)
		if (!traveler || !mastra)
			return { status: 'error' as const, errorMessage: 'Stopping a plan only works in a conversation with a traveler.' }
		try {
			const workflow = mastra.getWorkflow(PLAN_WORKFLOW)
			const running = await runningPlans(mastra, planOwner(traveler))
			for (const { runId, resourceId } of running)
				await (await workflow.createRun({ runId, resourceId })).cancel()
			return {
				status: 'success' as const,
				result: { stopped: running.length },
			}
		}
		catch (error) {
			return {
				status: 'error' as const,
				errorMessage: `The plan could not be stopped: ${error instanceof Error
					? error.message
					: 'unknown error'}`,
			}
		}
	},
})
