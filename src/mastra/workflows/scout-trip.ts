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
import { WATCH_WORKFLOW } from '../../lib/trips/watches'
import { fleet } from '../fleet'

const isScout = (id: string): id is FleetAgentId => id in fleet && fleet[id as FleetAgentId].role === 'scout'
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

const runScout = createStep({
	id: 'run-scout',
	inputSchema: z.object({
		tripId: z.string(),
		agent: z.string(),
	}),
	outputSchema: z.object({
		reports: z.array(reportSchema),
	}),
	execute: async ({ inputData: { tripId, agent }, mastra }) => {
		const reports: z.infer<typeof reportSchema>[] = []
		// A schedule's input is stored data: only a scout may be run from it.
		if (!isScout(agent))
			mastra.getLogger().warn('A watch names an agent that is not a scout and does nothing', { agent, tripId })
		for (const agentId of [agent].filter(isScout)) {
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

/** One run checks one trip with one scout. A trip's watches are schedules of it, see `watches.ts`. */
export const scoutTrip = createWorkflow({
	id: WATCH_WORKFLOW,
	inputSchema: z.object({
		tripId: z.string(),
		agent: z.string(),
	}),
	outputSchema: z.object({
		reports: z.array(reportSchema),
	}),
})
	.then(runScout)
	.commit()
