import type { Mastra } from '@mastra/core/mastra'
import type { FleetAgentId } from '../fleet'
import { RequestContext } from '@mastra/core/request-context'
import { createStep, createWorkflow } from '@mastra/core/workflows'
import { z } from 'zod'
import { database } from '../../lib/db'
import { setTraveler } from '../../lib/trips/access'
import { createDatabaseFindingLedger } from '../../lib/trips/findings'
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
export type Finding = z.infer<typeof findingSchema>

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

/** How findings are written for the concierge. */
export function findingsMessage(findings: Finding[]): string {
	return findings.map(f => `${f.title}\n${f.detail}\n${f.url}`).join('\n\n')
}

/**
 * Hand findings to the concierge on the trip's Discord conversation, who
 * decides what to pass on. False when the trip has no conversation yet or the
 * concierge could not take them, so they are offered again on the next run.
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
	const { action } = await sent.accepted
	return action === 'deliver' || action === 'wake'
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
				const findings = run.object?.findings ?? []
				const unseen = new Set(await ledger.unseen(tripId, agentId, findings.map(f => f.key)))
				const fresh = findings.filter(f => unseen.has(f.key))
				// A finding counts as told only once the concierge has it.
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

const scheduled = new Set<string>()

/** Give a trip its daily scout run, once. */
export async function ensureScoutSchedule(mastra: Mastra, tripId: string): Promise<void> {
	if (scheduled.has(tripId))
		return
	const resourceId = `trip:${tripId}`
	const existing = await mastra.schedules.list({ workflowId: WORKFLOW_ID, resourceId })
	if (existing.length === 0) {
		await mastra.schedules.create({
			id: `scout-trip-${tripId}`,
			workflowId: WORKFLOW_ID,
			cron: '0 7 * * *',
			timezone: 'Europe/Berlin',
			inputData: { tripId },
			resourceId,
		})
	}
	scheduled.add(tripId)
}
