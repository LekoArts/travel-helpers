import { RequestContext } from '@mastra/core/request-context'
import { createTool } from '@mastra/core/tools'
import { z } from 'zod'
import { narrowTraveler, setTraveler } from '../../lib/trips/access'
import { limitsSchema, planText } from '../../lib/trips/plan'
import { plans } from '../../lib/trips/plans'
import { currentTraveler } from '../traveler'
import { PLAN_WORKFLOW, plannedSchema, planThread } from '../workflows/plan-trip'

/**
 * Have the trip's day plan written and checked. The plan comes back with what
 * code found wrong with it, after the planner had one chance to mend it.
 */
export const planTripTool = createTool({
	id: 'plan-trip-tool',
	description: 'Have a day-by-day plan written for a trip. The plan is measured and checked by code: dates, order, time to get between stops, walking, opening hours where they are known, and bookings kept as they are. Takes several minutes. Use it for a whole plan or to redo one after the travelers changed something; answer small questions about a day yourself.',
	inputSchema: z.object({
		request: z.string().min(1).describe('Everything the planner needs: the place, who travels, what they want and do not want, their pace, where they stay, what was already decided. To change an earlier plan, include that plan and what to change. The planner does not see this conversation.'),
		limits: limitsSchema,
	}),
	background: { enabled: true, timeoutMs: 900_000 },
	execute: async ({ request, limits }, { mastra, requestContext, abortSignal }) => {
		const asker = requestContext && currentTraveler(requestContext)
		if (!asker || !mastra)
			return { status: 'error' as const, errorMessage: 'Planning only works in a conversation with a traveler.' }
		if (limits.endDate < limits.startDate)
			return { status: 'error' as const, errorMessage: 'The trip ends before it starts.' }
		// As with ask_agent: the planner works on the asker's trip and no other.
		const traveler = narrowTraveler(asker, asker.tripId)
		if (!traveler)
			return { status: 'error' as const, errorMessage: 'This conversation is not allowed to work on its trip.' }

		const calledOff = { status: 'error' as const, errorMessage: 'The plan was called off before it was started.' }
		if (abortSignal?.aborted)
			return calledOff
		const logger = mastra.getLogger()
		let runId: string | undefined
		let callOff: (() => void) | undefined
		try {
			const run = await mastra.getWorkflow(PLAN_WORKFLOW).createRun()
			runId = run.runId
			// A job that timed out or was called off stops its planner too.
			callOff = () => void run.cancel().catch(error => logger.warn('A plan that was called off could not be stopped', { error }))
			abortSignal?.addEventListener('abort', callOff, { once: true })
			// Called off while the run was being set up: the listener came too late to hear it.
			if (abortSignal?.aborted)
				return calledOff
			const plannerContext = new RequestContext()
			setTraveler(plannerContext, traveler)
			const done = await run.start({
				inputData: { request, limits },
				requestContext: plannerContext,
			})
			if (done.status !== 'success') {
				return { status: 'error' as const, errorMessage: `The plan could not be written: ${done.status === 'failed'
					? done.error.message
					: done.status}` }
			}
			const { plan, issues, provisional, repaired } = plannedSchema.parse(done.result)
			// Kept as checked, so that save_plan can put this plan on the trip and not a retyped one.
			const planId = traveler.tripId
				? await plans.keep(traveler.tripId, { plan, issues, provisional }).catch((error) => {
						logger.warn('A checked plan could not be kept for saving', { error })
						return null
					})
				: null
			const said = (severity: 'error' | 'warning') => issues.filter(issue => issue.severity === severity).map(issue => issue.message)
			return {
				status: 'success' as const,
				result: {
					// For save_plan, once the travelers agree. Null outside a trip's post, or when the plan could not be kept.
					planId,
					plan: planText(plan),
					// Still wrong after the planner's one chance to mend it. The travelers have to hear these.
					cannotWork: said('error'),
					toKnow: said('warning'),
					// Opening hours missing or not settled for the planned time. Not wrong, but not confirmed either.
					hoursNotConfirmed: provisional.map(stop => `${stop.name} (${stop.date}, ${stop.start} to ${stop.end})`),
					assumptions: plan.assumptions,
					unknowns: plan.unknowns,
					repaired,
				},
			}
		}
		catch (error) {
			return {
				status: 'error' as const,
				errorMessage: `The plan could not be written: ${error instanceof Error
					? error.message
					: 'unknown error'}`,
			}
		}
		finally {
			if (callOff)
				abortSignal?.removeEventListener('abort', callOff)
			// The drafts are working notes: the plan that counts goes to the concierge, and into Knowledge from there.
			// Removing them is tried once and can fail without changing the answer.
			const notes = runId && planThread(runId)
			if (notes) {
				await mastra.getAgent('itinerary').getMemory().then(memory => memory?.deleteThread(notes)).catch(error => logger.warn('The notes of a finished plan could not be removed', { error }))
			}
		}
	},
})
