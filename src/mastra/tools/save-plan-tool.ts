import type { PlanStore } from '../../lib/trips/plans'
import type { TripRecord } from '../../lib/trips/record'
import process from 'node:process'
import { createTool } from '@mastra/core/tools'
import { z } from 'zod'
import { planPage, plans } from '../../lib/trips/plans'
import { tripRecord } from '../../lib/trips/record'
import { knowledge } from '../knowledge'
import { currentTraveler } from '../traveler'

/** The page a trip's agreed plan lives on. */
export const PLAN_PAGE = 'plan'

/**
 * Save a checked plan on the trip, as code checked it. The model names the
 * plan by its id and nothing else: the trip is the one whose post the
 * conversation is in, and the page is rendered from the stored plan.
 */
export function createSavePlanTool(store: PlanStore, record: TripRecord) {
	return createTool({
		id: 'save-plan-tool',
		description: 'Save a day plan that plan_trip made on this trip in Knowledge, as the page plan, exactly as it was checked. Call it when the travelers agreed to the plan. Takes the planId plan_trip returned. An earlier saved plan is replaced.',
		inputSchema: z.object({
			planId: z.string().min(1).describe('The planId from plan_trip\'s result'),
		}),
		execute: async ({ planId }, { requestContext }) => {
			const traveler = requestContext && currentTraveler(requestContext)
			if (!traveler?.tripId || traveler.place !== 'trip')
				return { status: 'error' as const, errorMessage: 'A plan is saved on one trip. This only works in the trip\'s forum post.' }
			try {
				const kept = await store.find(planId)
				// Another trip's plan is answered like one that does not exist.
				if (!kept || kept.tripId !== traveler.tripId)
					return { status: 'error' as const, errorMessage: 'There is no plan with that id for this trip. Plans are kept for a week; have a new one made with plan_trip.' }
				const saved = await record.saveTripPage(traveler.tripId, PLAN_PAGE, planPage(kept))
				if (!saved)
					return { status: 'error' as const, errorMessage: 'Knowledge is not set up, so the plan could not be saved.' }
				if (saved.status === 'error')
					return { status: 'error' as const, errorMessage: `The plan could not be saved: ${saved.errorMessage}` }
				return {
					status: 'success' as const,
					result: {
						page: PLAN_PAGE,
						checkedOn: new Date(kept.madeAt).toISOString().slice(0, 10),
					},
				}
			}
			catch (error) {
				return {
					status: 'error' as const,
					errorMessage: `The plan could not be saved: ${error instanceof Error
						? error.message
						: 'unknown error'}`,
				}
			}
		},
	})
}

export const savePlanTool = createSavePlanTool(plans, tripRecord(knowledge, process.env.MASTRA_ORGANIZATION_ID, message => console.warn(message)))
