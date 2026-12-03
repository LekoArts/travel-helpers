import type { Mastra } from '@mastra/core/mastra'
import type { RequestContext } from '@mastra/core/request-context'
import type { Plan } from '../../lib/trips/plan'
import { createStep, createWorkflow } from '@mastra/core/workflows'
import { z } from 'zod'
import { travelTimes } from '../../lib/travel/routes'
import { memoryOwner } from '../../lib/trips/access'
import { issueSchema, limitsSchema, measureAndCheck, planSchema, repairRequest } from '../../lib/trips/plan'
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
})
export const plannedSchema = checkedSchema.extend({
	/** Whether the planner was sent back once to mend what code found. */
	repaired: z.boolean(),
})

/** The itinerary agent writes a plan, for the traveler the run was started for. */
async function write(mastra: Mastra, requestContext: RequestContext, ask: string): Promise<Plan> {
	const traveler = currentTraveler(requestContext)
	if (!traveler)
		throw new Error('A plan is written for a traveler')
	const owner = memoryOwner(traveler)
	const run = await mastra.getAgent('itinerary').generate(ask, {
		requestContext,
		memory: { resource: owner, thread: `itinerary:${owner}` },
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
	execute: async ({ inputData: { request, limits }, mastra, requestContext }) => ({
		plan: await write(mastra, requestContext, `${request}\n\nThe trip runs from ${limits.startDate} to ${limits.endDate}.${limits.maxWalkKmPerDay
			? ` At most ${limits.maxWalkKmPerDay} km of walking between stops in one day.`
			: ''}\nAlready booked, to keep exactly and mark as fixed: ${limits.fixed.length > 0
			? JSON.stringify(limits.fixed)
			: 'nothing'}.`),
	}),
})

const check = createStep({
	id: 'check',
	inputSchema: draftSchema,
	outputSchema: checkedSchema,
	execute: async ({ inputData: { plan }, getInitData }) => ({
		plan,
		issues: await measureAndCheck(plan, getInitData<z.infer<typeof inputSchema>>().limits, travelTimes),
	}),
})

/** One way back to the planner, and no more: what is still wrong after it goes to the travelers as it is. */
const repair = createStep({
	id: 'repair',
	inputSchema: checkedSchema,
	outputSchema: plannedSchema,
	execute: async ({ inputData: { plan, issues }, getInitData, mastra, requestContext }) => {
		if (!issues.some(issue => issue.severity === 'error'))
			return { plan, issues, repaired: false }
		try {
			const mended = await write(mastra, requestContext, repairRequest(plan, issues))
			return {
				plan: mended,
				issues: await measureAndCheck(mended, getInitData<z.infer<typeof inputSchema>>().limits, travelTimes),
				repaired: true,
			}
		}
		catch (error) {
			mastra.getLogger().warn('A plan could not be mended and is kept with its problems', { error })
			return { plan, issues, repaired: false }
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
