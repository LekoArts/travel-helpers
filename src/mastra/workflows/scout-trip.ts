import type { Mastra } from '@mastra/core/mastra'
import type { HandedOver, Handover } from '../../lib/trips/delivery'
import type { FleetAgentId } from '../fleet'
import { RequestContext } from '@mastra/core/request-context'
import { createStep, createWorkflow } from '@mastra/core/workflows'
import { z } from 'zod'
import { database } from '../../lib/db'
import { FLEET_PERSON, setTraveler } from '../../lib/trips/access'
import { DECISION_RUN, handOver } from '../../lib/trips/delivery'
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
	/** The new findings the concierge decided against. */
	skipped: z.number().optional(),
	/** Whether the trip has a Discord conversation the new findings could go to. */
	outcome: z.enum(['handed-over', 'no-conversation']).optional(),
	error: z.string().optional(),
})

/** A scout works for the trip, not for a person, so it never holds a private area. */
function tripContext(tripId: string): RequestContext {
	const requestContext = new RequestContext()
	setTraveler(requestContext, {
		personId: FLEET_PERSON,
		name: 'The fleet',
		place: 'trip',
		tripId,
		tripIds: [tripId],
	})
	return requestContext
}

const decisionsSchema = z.object({
	decisions: z.array(z.object({
		key: z.string().describe('The key of the finding, exactly as given'),
		message: z.string().describe('The short message to post in the trip\'s Discord post, without any link. At most 1200 characters. Empty when the travelers need not hear about it.'),
	})),
})

/**
 * Let the concierge decide which findings the trip hears about, post each
 * message in the trip's Discord post and put it into the conversation there.
 * Nothing when the trip has no Discord conversation yet.
 */
async function tellTrip(mastra: Mastra, tripId: string, agentId: FleetAgentId, findings: Finding[], receipts: Pick<Handover<Finding>, 'claim' | 'unclaim' | 'settle'>): Promise<HandedOver | undefined> {
	const concierge = mastra.getAgent('concierge')
	const resourceId = `trip:${tripId}`
	const memory = await concierge.getMemory()
	const { threads } = await memory!.listThreads({
		filter: { resourceId },
	})
	const conversation = threads.find(t => typeof t.metadata?.channel_externalThreadId === 'string')
	const chat = concierge.getChannels()?.sdk
	if (!conversation || !chat)
		return undefined
	const discordPost = chat.thread(conversation.metadata!.channel_externalThreadId as string)

	return handOver(findings, {
		...receipts,
		// Decided outside any conversation: nothing is posted by itself, and no earlier messages are there to leak.
		decide: async (open) => {
			const run = await concierge.generate(`The ${agentId} agent found the following for this trip. Decide for each finding whether the travelers should hear about it now. Give back every key. For a finding worth telling, write the short message to post in the trip's Discord post. Write no links: the finding's link is added under your message. For one that is not, leave the message empty.\n\n${findingsMessage(open)}`, {
				requestContext: tripContext(tripId),
				...DECISION_RUN,
				structuredOutput: { schema: decisionsSchema },
			})
			if (!run.object)
				throw new Error('The concierge ended without deciding')
			return run.object.decisions
		},
		post: message => discordPost.post(message),
		remember: async (message) => {
			const sent = concierge.sendSignal(
				{
					type: 'notification',
					tagName: 'scout-finding',
					attributes: { agent: agentId },
					contents: `You posted this in the trip's post after a scout found it:\n${message}`,
				},
				{
					resourceId,
					threadId: conversation.id,
					ifActive: { behavior: 'persist' },
					ifIdle: { behavior: 'persist' },
				},
			)
			await sent.accepted
			await sent.persisted
		},
	})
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
				// Holding the findings keeps a second run of this trip from telling them too.
				const hold = await ledger.hold(tripId, agentId, findings.map(f => f.key))
				if (hold.keys.length === 0) {
					reports.push({ agent: agentId, found: findings.length, told: 0 })
					continue
				}
				const fresh = findings.filter(f => hold.keys.includes(f.key))
				let handed: HandedOver | undefined
				let givenUp: string[] = []
				try {
					handed = await tellTrip(mastra as Mastra, tripId, agentId, fresh, {
						claim: key => ledger.claim(tripId, agentId, hold, key),
						unclaim: key => ledger.unclaim(tripId, agentId, hold, key),
						settle: key => ledger.settle(tripId, agentId, hold, [key], 'told'),
					})
				}
				finally {
					// Told only when Discord took the finding's own message. What is left
					// over is offered again next run, at most three times.
					await ledger.settle(tripId, agentId, hold, handed?.told ?? [], 'told')
					await ledger.settle(tripId, agentId, hold, handed?.skipped ?? [], 'skipped')
					givenUp = await ledger.release(tripId, agentId, hold, { offered: handed !== undefined })
				}
				const log = mastra.getLogger()
				if (handed?.failed.length)
					log.warn('Scout findings did not reach Discord and will be offered again', { agentId, tripId, keys: handed.failed })
				if (handed?.stranded.length)
					log.error('Scout findings are stuck as posting after Discord refused them and will not be offered again', { agentId, tripId, keys: handed.stranded })
				if (handed?.forgotten.length)
					log.warn('Scout findings are in Discord but not in the trip\'s conversation', { agentId, tripId, keys: handed.forgotten })
				if (givenUp.length > 0)
					log.warn('Gave up on scout findings that never reached Discord', { agentId, tripId, keys: givenUp })
				reports.push({
					agent: agentId,
					found: findings.length,
					told: handed?.told.length ?? 0,
					skipped: handed?.skipped.length ?? 0,
					outcome: handed ? 'handed-over' : 'no-conversation',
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
