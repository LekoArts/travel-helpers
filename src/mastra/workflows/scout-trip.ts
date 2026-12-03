import type { Mastra } from '@mastra/core/mastra'
import type { FleetAgentId } from '../fleet'
import { RequestContext } from '@mastra/core/request-context'
import { createStep, createWorkflow } from '@mastra/core/workflows'
import { z } from 'zod'
import { database } from '../../lib/db'
import { setTraveler } from '../../lib/trips/access'
import { createDatabaseFindingLedger, findingsMessage, usableFindings } from '../../lib/trips/findings'
import { fleet } from '../fleet'

const WORKFLOW_ID = 'scout-trip'
const scouts = (Object.keys(fleet) as FleetAgentId[]).filter(id => fleet[id].role === 'scout')
const ledger = createDatabaseFindingLedger(database)

const findingSchema = z.object({
	key: z.string().describe('Stays the same on every run for the same thing'),
	title: z.string(),
	detail: z.string().describe('What it is, when, where and what it costs, in two or three sentences'),
	url: z.string().describe('The page that shows it'),
})
type Finding = z.infer<typeof findingSchema>

const reportSchema = z.object({
	agent: z.string(),
	found: z.number(),
	told: z.number(),
	error: z.string().optional(),
})

/** A scout works for the trip, not for a person, so it never holds a private area. */
function tripContext(tripId: string): RequestContext {
	const requestContext = new RequestContext()
	setTraveler(requestContext, {
		personId: 'fleet',
		name: 'The fleet',
		place: 'trip',
		tripId,
		tripIds: [tripId],
	})
	return requestContext
}

/**
 * Hand findings to the concierge on the trip's Discord conversation, who
 * decides what to pass on. False when the trip has no conversation yet, the
 * concierge could not take them or its run failed, so they are offered again
 * on the next run. True does not prove a Discord message: the concierge may
 * have judged a finding not worth one.
 */
async function tellConcierge(mastra: Mastra, tripId: string, agentId: FleetAgentId, findings: Finding[]): Promise<boolean> {
	const concierge = mastra.getAgent('concierge')
	const resourceId = `trip:${tripId}`
	const memory = await concierge.getMemory()
	const { threads } = await memory!.listThreads({
		filter: { resourceId },
	})
	const thread = threads.find(t => t.metadata?.channel_externalThreadId)
	if (!thread)
		return false

	const sent = concierge.sendSignal(
		{
			type: 'notification',
			tagName: 'scout-finding',
			attributes: { agent: agentId },
			contents: findingsMessage(findings),
		},
		{
			resourceId,
			threadId: thread.id,
			ifIdle: {
				behavior: 'wake',
				streamOptions: {
					requestContext: tripContext(tripId),
				},
			},
		},
	)
	const accepted = await sent.accepted
	// The concierge was already in a run on this conversation and read them there.
	if (accepted.action === 'deliver')
		return true
	if (accepted.action !== 'wake')
		return false
	await accepted.output.consumeStream()
	return !accepted.output.error && await accepted.output.finishReason !== 'error'
}

const runScouts = createStep({
	id: 'run-scouts',
	inputSchema: z.object({
		tripId: z.string(),
	}),
	outputSchema: z.object({
		reports: z.array(reportSchema),
	}),
	execute: async ({ inputData: { tripId }, mastra }) => {
		const reports: z.infer<typeof reportSchema>[] = []
		for (const agentId of scouts) {
			try {
				const run = await mastra.getAgent(agentId).generate('Do today\'s check for this trip.', {
					requestContext: tripContext(tripId),
					memory: { resource: `trip:${tripId}`, thread: `${agentId}:trip:${tripId}` },
					maxSteps: 30,
					structuredOutput: {
						schema: z.object({
							findings: z.array(findingSchema),
						}),
					},
				})
				// Only an empty list means "checked, nothing found".
				if (!run.object)
					throw new Error('The scout ended without a report')
				const findings = usableFindings(run.object.findings)
				const unseen = new Set(await ledger.unseen(tripId, agentId, findings.map(f => f.key)))
				const fresh = findings.filter(f => unseen.has(f.key))
				// A finding counts as told only once the concierge has dealt with it.
				const told = fresh.length > 0 && await tellConcierge(mastra as Mastra, tripId, agentId, fresh)
				if (told)
					await ledger.markTold(tripId, agentId, fresh.map(f => f.key))
				reports.push({
					agent: agentId,
					found: findings.length,
					told: told ? fresh.length : 0,
				})
			}
			catch (error) {
				// One scout failing must not stop the other.
				mastra.getLogger().error('A scout run failed', { agentId, tripId, error })
				reports.push({
					agent: agentId,
					found: 0,
					told: 0,
					error: error instanceof Error
						? error.message
						: 'unknown error',
				})
			}
		}
		return { reports }
	},
})

/** One run checks one trip with every scout. Each trip has its own daily schedule of it. */
export const scoutTrip = createWorkflow({
	id: WORKFLOW_ID,
	inputSchema: z.object({
		tripId: z.string(),
	}),
	outputSchema: z.object({
		reports: z.array(reportSchema),
	}),
})
	.then(runScouts)
	.commit()

const DAY_MS = 24 * 60 * 60 * 1000
/** A trip nobody writes in for this long stops being checked. */
const QUIET_DAYS = 60
const checked = new Map<string, { at: number, done: Promise<void> }>()

async function schedule(mastra: Mastra, tripId: string): Promise<void> {
	const resourceId = `trip:${tripId}`
	const endAt = Date.now() + QUIET_DAYS * DAY_MS
	// A plain list leaves out schedules that ran out.
	const [existing] = [
		...await mastra.schedules.list({ workflowId: WORKFLOW_ID, resourceId }),
		...await mastra.schedules.list({ workflowId: WORKFLOW_ID, resourceId, status: 'completed' }),
	]
	if (existing?.status === 'active') {
		await mastra.schedules.update(existing.id, { endAt })
		return
	}
	// A schedule that ran out cannot be extended, and a paused one stays paused.
	if (existing?.status === 'paused')
		return
	if (existing)
		await mastra.schedules.delete(existing.id)
	await mastra.schedules.create({
		id: `scout-trip-${tripId}`,
		workflowId: WORKFLOW_ID,
		cron: '0 7 * * *',
		timezone: 'Europe/Berlin',
		endAt,
		inputData: { tripId },
		resourceId,
	})
}

/**
 * Give a trip its daily scout run, and keep it going while people write in the
 * trip's post. Looks at the schedule at most once a day per trip.
 */
export function ensureScoutSchedule(mastra: Mastra, tripId: string): Promise<void> {
	const last = checked.get(tripId)
	if (last && Date.now() - last.at < DAY_MS)
		return last.done
	const done = schedule(mastra, tripId).catch((error) => {
		checked.delete(tripId)
		throw error
	})
	checked.set(tripId, {
		at: Date.now(),
		done,
	})
	return done
}
