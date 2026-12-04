import type { Mastra } from '@mastra/core/mastra'
import type { RequestContext } from '@mastra/core/request-context'
import type { Plan } from '../../lib/trips/plan'
import { createStep, createWorkflow } from '@mastra/core/workflows'
import { z } from 'zod'
import { hoursNear } from '../../lib/travel/hours'
import { travelTimes } from '../../lib/travel/routes'
import { connectionFor } from '../../lib/travel/transit'
import { memoryOwner } from '../../lib/trips/access'
import { issueSchema, limitsSchema, measureAndCheck, planRequest, planSchema, provisionalSchema, repairRequest } from '../../lib/trips/plan'
import { currentTraveler } from '../traveler'

export const PLAN_WORKFLOW = 'plan-trip'

const inputSchema = z.object({
	request: z.string().min(1),
	limits: limitsSchema,
})
const draftSchema = z.object({ plan: planSchema })
const checkedSchema = z.object({
	plan: planSchema,
	issues: z.array(issueSchema),
	/** Stops whose opening hours nobody could confirm. */
	provisional: z.array(provisionalSchema),
})
export const plannedSchema = checkedSchema.extend({
	/** Whether the planner was sent back once to mend what code found. */
	repaired: z.boolean(),
})

/** What a step hands the planner: who the run is for, and when it has been called off. */
interface Run { mastra: Mastra, requestContext: RequestContext, runId: string, abortSignal: AbortSignal }

/** The thread a run's planner writes in. Removed when the run is over. */
export const planThread = (runId: string): string => `itinerary:${runId}`

/** The itinerary agent writes a plan, for the traveler the run was started for. */
async function write({ mastra, requestContext, runId, abortSignal }: Run, ask: string): Promise<Plan> {
	const traveler = currentTraveler(requestContext)
	if (!traveler)
		throw new Error('A plan is written for a traveler')
	const run = await mastra.getAgent('itinerary').generate(ask, {
		requestContext,
		// One thread per run: two plans written at once do not read each other's drafts.
		memory: {
			resource: memoryOwner(traveler),
			thread: planThread(runId),
		},
		abortSignal,
		maxSteps: 30,
		structuredOutput: { schema: planSchema },
	})
	if (!run.object)
		throw new Error('The itinerary agent ended without a plan')
	return run.object
}

const draft = createStep({
	id: 'draft',
	inputSchema,
	outputSchema: draftSchema,
	execute: async ({ inputData: { request, limits }, mastra, requestContext, runId, abortSignal }) => ({
		plan: await write({
			mastra,
			requestContext,
			runId,
			abortSignal,
		}, planRequest(request, limits)),
	}),
})

const check = createStep({
	id: 'check',
	inputSchema: draftSchema,
	outputSchema: checkedSchema,
	execute: async ({ inputData: { plan }, getInitData, abortSignal }) =>
		measureAndCheck(plan, getInitData<z.infer<typeof inputSchema>>().limits, travelTimes, abortSignal, hoursNear, connectionFor),
})

/** One way back to the planner, and no more: what is still wrong after it goes to the travelers as it is. */
const repair = createStep({
	id: 'repair',
	inputSchema: checkedSchema,
	outputSchema: plannedSchema,
	execute: async ({ inputData: { plan, issues, provisional }, getInitData, mastra, requestContext, runId, abortSignal }) => {
		if (!issues.some(issue => issue.severity === 'error')) {
			return {
				plan,
				issues,
				provisional,
				repaired: false,
			}
		}
		const { request, limits } = getInitData<z.infer<typeof inputSchema>>()
		try {
			// The request is given again: the mending does not lean on what the thread remembers.
			const mended = await write({
				mastra,
				requestContext,
				runId,
				abortSignal,
			}, repairRequest(planRequest(request, limits), plan, issues))
			return {
				...await measureAndCheck(mended, limits, travelTimes, abortSignal, hoursNear, connectionFor),
				repaired: true,
			}
		}
		catch (error) {
			// A run that was called off is not a plan to keep.
			if (abortSignal.aborted)
				throw error
			mastra.getLogger().warn('A plan could not be mended and is kept with its problems', { error })
			return {
				plan,
				issues,
				provisional,
				repaired: false,
			}
		}
	},
})

/** Write a trip's day plan, measure and check it, and send it back once when it cannot work. */
export const planTrip = createWorkflow({
	id: PLAN_WORKFLOW,
	inputSchema,
	outputSchema: plannedSchema,
})
	.then(draft)
	.then(check)
	.then(repair)
	.commit()
