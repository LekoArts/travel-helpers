import type { Mastra } from '@mastra/core/mastra'
import type { Delivered } from '../../lib/trips/delivery'
import type { FleetAgentId } from '../fleet'
import { RequestContext } from '@mastra/core/request-context'
import { createStep, createWorkflow } from '@mastra/core/workflows'
import { z } from 'zod'
import { database } from '../../lib/db'
import { FLEET_PERSON, setTraveler } from '../../lib/trips/access'
import { deliver } from '../../lib/trips/delivery'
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
	/** How the concierge's run on the new findings ended, when there were any. */
	outcome: z.enum([
		'ran',
		'failed',
		'elsewhere',
		'busy',
		'no-conversation',
	]).optional(),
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

/**
 * Hand findings to the concierge on the trip's Discord conversation, who
 * decides what to pass on, and report which of them Discord shows afterwards.
 * Nothing when the trip has no Discord conversation yet.
 */
async function tellConcierge(mastra: Mastra, tripId: string, agentId: FleetAgentId, findings: Finding[]): Promise<Delivered<Finding> | undefined> {
	const concierge = mastra.getAgent('concierge')
	const resourceId = `trip:${tripId}`
	const memory = await concierge.getMemory()
	const { threads } = await memory!.listThreads({
		filter: { resourceId },
	})
	const thread = threads.find(t => typeof t.metadata?.channel_externalThreadId === 'string')
	const chat = concierge.getChannels()?.sdk
	if (!thread || !chat)
		return undefined
	const discordThreadId = thread.metadata!.channel_externalThreadId as string
	const { adapter } = chat.thread(discordThreadId)

	return deliver(findings, {
		ownMessages: async () => {
			const { messages } = await adapter.fetchMessages(discordThreadId, { limit: 50 })
			return messages.filter(message => message.author.isMe).map(message => ({ id: message.id, text: message.text }))
		},
		wake: async (open) => {
			const sent = concierge.sendSignal(
				{
					type: 'notification',
					tagName: 'scout-finding',
					attributes: { agent: agentId },
					contents: findingsMessage(open),
				},
				{
					resourceId,
					threadId: thread.id,
					ifActive: { behavior: 'discard' },
					ifIdle: {
						behavior: 'wake',
						streamOptions: {
							requestContext: tripContext(tripId),
							// The concierge may hand work to another agent first. Its answer comes after that.
							untilIdle: true,
						},
					},
				},
			)
			const accepted = await sent.accepted
			// Another server may own the conversation and take the findings into a run of its own.
			if (accepted.action === 'deliver')
				return { end: 'elsewhere' }
			if (accepted.action !== 'wake')
				return { end: 'busy' }
			try {
				await accepted.output.consumeStream()
				const failed = accepted.output.error || await accepted.output.finishReason === 'error'
				return {
					end: failed ? 'failed' : 'ran',
					text: await accepted.output.text,
				}
			}
			catch {
				return { end: 'failed', text: '' }
			}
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
				let delivered: Delivered<Finding> | undefined
				let givenUp: string[] = []
				try {
					delivered = await tellConcierge(mastra as Mastra, tripId, agentId, fresh)
				}
				finally {
					// Told only when the finding's link is in Discord. The rest is offered
					// again next run, which counts as an offer once the concierge had it.
					const told = delivered?.told.map(f => f.key) ?? []
					await ledger.told(tripId, agentId, hold, told)
					givenUp = await ledger.release(tripId, agentId, hold, { offered: delivered !== undefined && delivered.end !== 'busy' })
				}
				const told = delivered?.told.length ?? 0
				const outcome = delivered
					? delivered.end ?? 'ran'
					: 'no-conversation'
				const log = mastra.getLogger()
				if (delivered && told < fresh.length && outcome !== 'busy') {
					log.warn('Scout findings are not in Discord after the concierge had them', {
						agentId,
						tripId,
						outcome,
						offered: fresh.length,
						told,
					})
				}
				if (givenUp.length > 0)
					log.warn('Gave up on scout findings that never reached Discord', { agentId, tripId, keys: givenUp })
				reports.push({
					agent: agentId,
					found: findings.length,
					told,
					outcome,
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
