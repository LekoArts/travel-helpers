import type { Mastra } from '@mastra/core/mastra'
import type { Traveler } from '../../lib/trips/access'
import { RequestContext } from '@mastra/core/request-context'
import { createTool } from '@mastra/core/tools'
import { z } from 'zod'
import { findLocation } from '../../lib/travel/places'
import { narrowTraveler, setTraveler } from '../../lib/trips/access'
import { limitsSchema, onPlaceClock, planText } from '../../lib/trips/plan'
import { MAX_DAYS, PLAN_TIME_MS } from '../../lib/trips/planning'
import { googleAlone, plans, withKeptDays } from '../../lib/trips/plans'
import { keepPosted } from '../progress'
import { currentTraveler } from '../traveler'
import { PLAN_WORKFLOW, plannedSchema, planThreads } from '../workflows/plan-trip'

/** How long a plan job may take before the background task gives up on it. */
const PLAN_TASK_MS = 900_000

/**
 * Whose plans a run may see and stop: the trip of a trip post, or the person
 * in their DM. From the signed traveler, never from a model's argument.
 */
export function planOwner(traveler: Traveler) {
	return traveler.place === 'trip' && traveler.tripId
		? `trip:${traveler.tripId}`
		: `dm:${traveler.personId}`
}

type PlanFleet = Pick<Mastra, 'getWorkflow'>

/**
 * The plans of an owner that are still running. A run left `running` by a
 * server that died is past the job's time and not counted.
 */
export async function runningPlans(mastra: PlanFleet, owner: string, now = Date.now()) {
	const { runs } = await mastra.getWorkflow(PLAN_WORKFLOW).listWorkflowRuns({
		resourceId: owner,
		status: 'running',
		summary: true,
		perPage: 10,
		page: 0,
	})
	return runs.filter(run => run.resourceId === owner && now - new Date(run.createdAt).getTime() < PLAN_TASK_MS)
}

/**
 * Have the trip's day plan written and checked. The plan comes back with what
 * code found wrong with it, after the planner had one chance to mend it.
 */
export const planTripTool = createTool({
	id: 'plan-trip-tool',
	description: 'Have a day-by-day plan written for a trip. Places are researched first, with the weather and public holidays of the dates. The plan is measured and checked by code: dates, order, time to get between stops, walking, opening hours where they are known, and bookings kept as they are. Takes several minutes. Use it for a whole plan or to redo one after the travelers changed something; answer small questions about a day yourself.',
	inputSchema: z.object({
		request: z.string().min(1).describe('Everything the planner needs: the place, who travels, what they want and do not want, their pace, where they stay, what was already decided. To change an earlier plan, include that plan and what to change. The planner does not see this conversation.'),
		destination: z.string().min(1).describe('The place the trip goes to, with its country, such as "Lisbon, Portugal". The weather is looked up for it'),
		limits: limitsSchema,
		interests: z.array(z.string()).default([]).describe('What the travelers like, one or two words each, such as "street food" or "architecture". Places that match come first'),
		visited: z.array(z.string()).default([]).describe('Places the travelers said they have been to, by name, from the history in their profiles and from the trip. Empty when they named none; never guess'),
		wantNew: z.boolean().default(false).describe('True when the travelers want only places new to them. Visited places are then left out'),
		budget: z.object({
			amount: z.number().positive(),
			currency: z.string().length(3).describe('ISO 4217 code, for example "EUR"'),
			travelers: z.number().int().positive(),
		}).optional().describe('What the travelers want to spend on the days themselves, when they named a sum. The plan then comes back with its costs added up'),
		keep: z.string().optional().describe('To add or redo some days of a plan the travelers already have: the planId of that plan. Give startDate and endDate for the days to plan only; the other days of that plan are kept as they were checked, and the result is the whole plan, ready to save'),
	}),
	background: { enabled: true, timeoutMs: PLAN_TASK_MS },
	execute: async ({ request: told, destination, limits: asked, interests, visited, wantNew, budget, keep }, { mastra, requestContext, abortSignal }) => {
		const asker = requestContext && currentTraveler(requestContext)
		if (!asker || !mastra)
			return { status: 'error' as const, errorMessage: 'Planning only works in a conversation with a traveler.' }
		if (asked.endDate < asked.startDate)
			return { status: 'error' as const, errorMessage: 'The trip ends before it starts.' }
		if ((Date.parse(asked.endDate) - Date.parse(asked.startDate)) / 86_400_000 >= MAX_DAYS)
			return { status: 'error' as const, errorMessage: `One plan covers ${MAX_DAYS} days at most. Ask for a part of the trip.` }
		// As with ask_agent: the planner works on the asker's trip and no other.
		const traveler = narrowTraveler(asker, asker.tripId)
		if (!traveler)
			return { status: 'error' as const, errorMessage: 'This conversation is not allowed to work on its trip.' }

		// The days of an earlier plan that stay. Only a plan made for this trip, and the travelers hear when it is gone.
		const earlier = keep
			? await plans.find(keep).catch(() => undefined)
			: undefined
		if (keep && (!earlier || earlier.tripId !== traveler.tripId))
			return { status: 'error' as const, errorMessage: 'That earlier plan is not kept any more, or was made for another trip. Plan all the days again.' }
		const keptDays = earlier?.plan.days.filter(day => day.date < asked.startDate || day.date > asked.endDate) ?? []
		const request = keptDays.length > 0
			? `${told}\n\nThese days are planned already and stay as they are; do not plan them, and do not visit their places again: ${keptDays.map(day => `${day.date}: ${day.stops.map(stop => stop.name).join(', ')}`).join('; ')}.`
			: told

		// Hours given on another clock are turned into the destination's here, by code, before anything plans around them.
		let limits = asked
		if (asked.fixed.some(booking => booking.timezone)) {
			const zone = (await findLocation(destination).catch(() => undefined))?.timezone
			const fixed = zone
				? asked.fixed.map(booking => onPlaceClock(booking, zone))
				: []
			if (!zone || fixed.includes(undefined))
				return { status: 'error' as const, errorMessage: 'The times given on another clock could not be turned into the destination\'s. Check the time zone names and the destination, or give the times as they are there.' }
			limits = {
				...asked,
				fixed: fixed.flatMap(parts => parts ?? []).filter(part => part.date >= asked.startDate && part.date <= asked.endDate),
			}
		}

		const calledOff = { status: 'error' as const, errorMessage: 'The plan was called off before it was started.' }
		if (abortSignal?.aborted)
			return calledOff
		const logger = mastra.getLogger()
		const owner = planOwner(traveler)
		// One plan at a time per trip: a traveler asking about the running plan does not start a second one.
		const running = await runningPlans(mastra, owner).catch((error) => {
			logger.warn('Running plans could not be listed', { error })
			return []
		})
		if (running.length > 0)
			return { status: 'error' as const, errorMessage: 'A plan for this trip is already being worked out. Wait for it, or stop it with cancel_plan first.' }
		let runId: string | undefined
		let callOff: (() => void) | undefined
		let outOfTime: ReturnType<typeof setTimeout> | undefined
		let tookTooLong = false
		const stopPosting = keepPosted(mastra, requestContext, { what: 'the day plan is being worked out', usually: 'about 10 minutes' })
		try {
			const run = await mastra.getWorkflow(PLAN_WORKFLOW).createRun({ resourceId: owner })
			runId = run.runId
			// A job that timed out or was called off stops its planner too.
			callOff = () => void run.cancel().catch(error => logger.warn('A plan that was called off could not be stopped', { error }))
			abortSignal?.addEventListener('abort', callOff, { once: true })
			// Called off while the run was being set up: the listener came too late to hear it.
			if (abortSignal?.aborted)
				return calledOff
			// The whole run has its time, research to costs. Past it the run is stopped like one called off.
			outOfTime = setTimeout(() => {
				tookTooLong = true
				callOff?.()
			}, PLAN_TIME_MS)
			const plannerContext = new RequestContext()
			setTraveler(plannerContext, traveler)
			const done = await run.start({
				inputData: {
					request,
					destination,
					limits,
					interests,
					visited,
					wantNew,
					budget,
				},
				requestContext: plannerContext,
			})
			if (tookTooLong)
				return { status: 'error' as const, errorMessage: `The plan took longer than ${PLAN_TIME_MS / 60_000} minutes and was stopped. Ask for fewer days at once.` }
			// A cancelled run ends as `canceled`, a status its type leaves out (seen in production).
			const status: string = done.status
			if (status === 'canceled')
				return { status: 'error' as const, errorMessage: 'The plan was stopped before it was finished, by cancel_plan or by hand. No plan was made.' }
			if (done.status !== 'success') {
				return { status: 'error' as const, errorMessage: `The plan could not be written: ${done.status === 'failed'
					? done.error.message
					: done.status}` }
			}
			// Called off just as the run ended well: nothing is kept for saving, and nothing is handed back as a plan.
			if (abortSignal?.aborted)
				return { status: 'error' as const, errorMessage: 'The plan was called off.' }
			const planned = plannedSchema.parse(done.result)
			const { repaired, costs, notConsidered } = planned
			const { plan, issues, provisional } = earlier
				? withKeptDays(planned, earlier, asked)
				: planned
			// A sum that priced a day the merge left out is no sum of this plan.
			const pricedLeftOut = Boolean(earlier && costs && planned.plan.days.some(day => day.date < asked.startDate || day.date > asked.endDate))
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
					// Open by Google Maps' hours alone, which are not kept and are not the venue's own word. place_details shows them.
					openByGoogleOnly: googleAlone(plan, provisional, issues),
					assumptions: plan.assumptions,
					unknowns: plan.unknowns,
					repaired,
					// Only with a budget. Added up by code from costs the budget agent named.
					// With kept days, only the new days are in the sum, so it is not held against the whole budget.
					costs: pricedLeftOut
						? null
						: costs && keptDays.length > 0
							? {
									...costs,
									withinBudget: undefined,
									onlyFor: `${asked.startDate} to ${asked.endDate}: the kept days' costs are not in this sum, so it says nothing about the whole trip's budget.`,
								}
							: costs,
					// What a failed lookup kept out of the plan. The travelers should hear it.
					notConsidered: pricedLeftOut
						? [...notConsidered, 'The costs were worked out with a day that was not asked for, so they are left out; ask again for them.']
						: notConsidered,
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
			stopPosting()
			clearTimeout(outOfTime)
			if (callOff)
				abortSignal?.removeEventListener('abort', callOff)
			// The drafts are working notes: the plan that counts goes to the concierge, and into Knowledge from there.
			// They are removed after the answer, so it does not wait for the observer to finish its notes on them.
			if (runId)
				void removeNotes(mastra, runId)
		}
	},
})

/** What `Memory.omEngine` gives: the observer's work on a thread can be waited for. */
interface Observer { waitForBuffering: (threadId: string, resourceId: null, timeoutMs: number) => Promise<void> }

/**
 * Remove a finished plan's working notes. The observer may still be writing notes on a thread when the
 * run ends, and a thread deleted under it leaves an error, so its work is waited for, a minute at most.
 * Removing them is tried once and can fail without changing the answer.
 */
export async function removeNotes(mastra: Pick<Mastra, 'getAgent' | 'getLogger'>, runId: string) {
	await Promise.all(planThreads(runId).map(async ({ agent, thread }) => {
		try {
			const memory = await mastra.getAgent(agent).getMemory()
			const observer = await (memory as { omEngine?: Promise<Observer | null> } | undefined)?.omEngine
			await observer?.waitForBuffering(thread, null, 60_000)
			await memory?.deleteThread(thread)
		}
		catch (error) {
			mastra.getLogger().warn('The notes of a finished plan could not be removed', { error })
		}
	}))
}
