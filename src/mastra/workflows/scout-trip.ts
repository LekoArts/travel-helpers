import type { Mastra } from '@mastra/core/mastra'
import type { HandedOver, Handover } from '../../lib/trips/delivery'
import type { FindingLedger, WatchStates } from '../../lib/trips/findings'
import type { TripRecord } from '../../lib/trips/record'
import type { Observed } from '../../lib/trips/rules'
import type { RuleKind } from '../../lib/trips/watches'
import type { FleetAgentId } from '../fleet'
import { randomUUID } from 'node:crypto'
import process from 'node:process'
import { RequestContext } from '@mastra/core/request-context'
import { createStep, createWorkflow } from '@mastra/core/workflows'
import { z } from 'zod'
import { database } from '../../lib/db'
import { getForecast } from '../../lib/travel/forecast'
import { hazardsNear } from '../../lib/travel/hazards'
import { todayInBerlin, toLocal, zoneAt } from '../../lib/travel/zones'
import { FLEET_PERSON, setTraveler } from '../../lib/trips/access'
import { DECISION_RUN, handOver } from '../../lib/trips/delivery'
import { createDatabaseFindingLedger, createDatabaseWatchStates, findingsMessage, usableFindings } from '../../lib/trips/findings'
import { tripRecord } from '../../lib/trips/record'
import { advance, caughtUp, changes, fromMissingSource, hazardState, RULES, underToldIds, watchStateSchema, weatherState, withToldLevels } from '../../lib/trips/rules'
import { isRuleKind, WATCH_WORKFLOW } from '../../lib/trips/watches'
import { fleet } from '../fleet'
import { knowledge } from '../knowledge'

const isScout = (id: string): id is FleetAgentId => id in fleet && fleet[id as FleetAgentId].role === 'scout'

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
export async function tellTrip(mastra: Mastra, tripId: string, agentId: string, findings: Finding[], receipts: Pick<Handover<Finding>, 'claim' | 'unclaim' | 'settle'>): Promise<HandedOver | undefined> {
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
			// Memory needs a thread. This one stores nothing, observes nothing and is gone after the decision.
			const thread = `decision:${tripId}:${randomUUID()}`
			try {
				const run = await concierge.generate(decisionPrompt(agentId, findingsMessage(open)), {
					requestContext: tripContext(tripId),
					...DECISION_RUN,
					memory: {
						resource: `decision:${tripId}`,
						thread,
						options: { readOnly: true, observationalMemory: false, lastMessages: false },
					},
					structuredOutput: { schema: decisionsSchema },
				})
				if (!run.object)
					throw new Error('The concierge ended without deciding')
				return run.object.decisions
			}
			finally {
				await memory!.deleteThread(thread).catch(() => {})
			}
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

/** What the concierge is asked when findings come in. */
export function decisionPrompt(agentId: string, findings: string, now = new Date()): string {
	const source = isRuleKind(agentId)
		? `The trip's ${agentId} watch`
		: `The ${agentId} agent`
	return `${source} found the following for this trip. Today is ${todayInBerlin(now)}, so say how far ahead a day is from that, not from a guess. Decide for each finding whether the travelers should hear about it now. Give back every key. For a finding worth telling, write the short message to post in the trip's Discord post. Write no links: a finding's link, when it has one, is added under your message. For one that is not, leave the message empty.\n\n${findings}`
}

type Report = z.infer<typeof reportSchema>
type Tell = (mastra: Mastra, tripId: string, agentId: string, findings: Finding[], receipts: Pick<Handover<Finding>, 'claim' | 'unclaim' | 'settle'>) => Promise<HandedOver | undefined>
interface Log { warn: (message: string, data?: Record<string, unknown>) => void, error: (message: string, data?: Record<string, unknown>) => void }

/** What a run of the workflow works with. Tests hand in their own. */
export interface ScoutTripDeps {
	ledger: FindingLedger
	states: WatchStates
	forecast: typeof getForecast
	hazards: typeof hazardsNear
	zone: typeof zoneAt
	tell: Tell
	record: Pick<TripRecord, 'noteOnTrip'>
	now: () => number
}

const day = (at: number): string => new Date(at).toISOString().slice(0, 10)

const watchInputSchema = z.object({
	tripId: z.string(),
	agent: z.string(),
	// Where and when, for a watch that code runs by rule. A scout reads them off the trip.
	lat: z.number().min(-90).max(90).optional(),
	lon: z.number().min(-180).max(180).optional(),
	from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
	until: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
})

export function createScoutTrip({ ledger, states, forecast, hazards, zone, tell, record, now }: ScoutTripDeps) {
	/**
	 * Offer findings to the trip once: hold them, let the concierge decide, post,
	 * and record how each ended. What did not get through is offered again next
	 * run, at most three times.
	 */
	async function offer(mastra: Mastra, log: Log, tripId: string, agentId: string, findings: Finding[], mayPost: () => Promise<boolean> = async () => true): Promise<{ report: Report, told: string[] }> {
		// Holding the findings keeps a second run of this trip from telling them too.
		const hold = await ledger.hold(tripId, agentId, findings.map(f => f.key))
		if (hold.keys.length === 0) {
			return {
				report: { agent: agentId, found: findings.length, told: 0 },
				told: [],
			}
		}
		const held = new Set(hold.keys)
		const fresh = findings.filter(f => held.has(f.key))
		let handed: HandedOver | undefined
		let givenUp: string[] = []
		try {
			handed = await tell(mastra, tripId, agentId, fresh, {
				// A run that lost its watch posts nothing more: the run that has it now decides what the trip hears.
				claim: async key => await mayPost() && ledger.claim(tripId, agentId, hold, key),
				unclaim: key => ledger.unclaim(tripId, agentId, hold, key),
				settle: key => ledger.settle(tripId, agentId, hold, [key], 'told'),
			})
		}
		finally {
			// Told only when Discord took the finding's own message.
			await ledger.settle(tripId, agentId, hold, handed?.told ?? [], 'told')
			await ledger.settle(tripId, agentId, hold, handed?.skipped ?? [], 'skipped')
			givenUp = await ledger.release(tripId, agentId, hold, { offered: handed !== undefined })
		}
		if (handed?.failed.length)
			log.warn('Scout findings did not reach Discord and will be offered again', { agentId, tripId, keys: handed.failed })
		if (handed?.stranded.length)
			log.error('Scout findings are stuck as posting after Discord refused them or did not answer, and will not be offered again', { agentId, tripId, keys: handed.stranded })
		if (handed?.forgotten.length)
			log.warn('Scout findings are in Discord but not in the trip\'s conversation', { agentId, tripId, keys: handed.forgotten })
		if (givenUp.length > 0)
			log.warn('Gave up on scout findings that never reached Discord', { agentId, tripId, keys: givenUp })
		return {
			report: {
				agent: agentId,
				found: findings.length,
				told: handed?.told.length ?? 0,
				skipped: handed?.skipped.length ?? 0,
				outcome: handed ? 'handed-over' : 'no-conversation',
			},
			told: handed?.told ?? [],
		}
	}

	/** What the rule sees now, and which days or events it did not see but must not forget. */
	async function observe(kind: RuleKind, at: { lat: number, lon: number, from: string, until: string }): Promise<{ seen: Observed, keep: (id: string, also?: string[]) => boolean } | undefined> {
		// The day it is at the destination: at 07:00 in Berlin, Los Angeles is still on the day before.
		const today = toLocal(new Date(now()), await zone({ lat: at.lat, lon: at.lon })).slice(0, 10)
		// The schedule runs a day past the last day, for places west of UTC. Elsewhere the trip is over by then.
		if (today > at.until)
			return undefined
		if (kind === 'hazards') {
			const found = await hazards({
				lat: at.lat,
				lon: at.lon,
				withinKm: RULES.hazardWithinKm,
				sinceDays: RULES.hazardSinceDays,
			}, now())
			return {
				seen: hazardState(found.events),
				keep: fromMissingSource(found.missing),
			}
		}
		const start = at.from > today
			? at.from
			: today
		const answer = await forecast({ lat: at.lat, lon: at.lon }, start, at.until, now())
		// Days the forecast does not reach yet are not days without rain.
		if (!answer.available)
			return undefined
		// A day that is over drops out. One the forecast left out this time stays as it was told.
		return {
			seen: weatherState(answer.days),
			keep: id => id >= today,
		}
	}

	/** The changes that are done with, of those asked about. */
	async function settledOf(tripId: string, kind: RuleKind, keys: string[]): Promise<string[]> {
		const outcomes = await ledger.outcomes(tripId, kind, keys)
		return keys.filter(key => ['told', 'skipped', 'posting'].includes(outcomes[key]))
	}

	/** A watch by rule: code looks, compares with what the trip was told, and only a change goes any further. */
	async function runRule(mastra: Mastra, log: Log, kind: RuleKind, input: z.infer<typeof watchInputSchema>): Promise<Report> {
		const { tripId, lat, lon, from, until } = input
		if (lat === undefined || lon === undefined || !from || !until) {
			return {
				agent: kind,
				found: 0,
				told: 0,
				error: 'The watch has no place or dates. Start it again.',
			}
		}
		const taken = await states.take(tripId, kind)
		// Another run has this watch right now.
		if (!taken)
			return { agent: kind, found: 0, told: 0 }
		try {
			const place = `${lat.toFixed(2)},${lon.toFixed(2)}`
			const stored = watchStateSchema.safeParse(taken.state === undefined
				? undefined
				: JSON.parse(taken.state))
			// A watch that moved to another place starts over.
			const same = stored.success && stored.data.place === place
			const left = same
				? stored.data.pending ?? []
				: []
			// A run that died after telling left its changes behind: the ledger says which of them got through.
			const previous = caughtUp(same
				? stored.data.items
				: {}, left, left.length > 0
				? await settledOf(tripId, kind, left.map(change => change.key))
				: [])
			const observed = await observe(kind, { lat, lon, from, until })
			if (!observed) {
				await states.letGo(tripId, kind, taken)
				return { agent: kind, found: 0, told: 0 }
			}
			const seen = withToldLevels(previous, underToldIds(previous, observed.seen), observed.keep)
			const changed = changes(previous, seen, { tripId, kind, place })
			let report: Report = { agent: kind, found: 0, told: 0 }
			let settled: string[] = []
			if (changed.length > 0) {
				const pending = changed.map(({ id, key, state }) => ({
					id,
					key,
					state,
					...seen[id]!.rank !== undefined && { rank: seen[id]!.rank },
					...seen[id]!.also && { also: seen[id]!.also },
				}))
				if (!await states.hold(tripId, kind, taken, JSON.stringify({ place, items: previous, pending }))) {
					log.warn('A rule watch ran longer than its hold, so nothing was told', { tripId, kind })
					return report
				}
				const offered = await offer(mastra, log, tripId, kind, changed.map(({ key, title, detail, url }) => ({ key, title, detail, url })), () => states.renew(tripId, kind, taken))
				report = offered.report
				for (const change of changed.filter(c => offered.told.includes(c.key))) {
					// The sentence is this code's own: no words of a provider go into Knowledge.
					const noted = await record.noteOnTrip(tripId, 'conditions', `${day(now())}: ${change.sentence}`)
					if (noted?.status === 'error') {
						log.warn('A rule finding was posted but not noted on the trip', {
							tripId,
							kind,
							key: change.key,
							reason: noted.errorMessage,
						})
					}
				}
				// The ledger knows how each change ended, also one a run that crashed had already told.
				// One left as posting may be in Discord and is never offered again, so it counts as told.
				settled = await settledOf(tripId, kind, changed.map(c => c.key))
			}
			const next = advance(previous, seen, changed, settled, observed.keep)
			if (!await states.put(tripId, kind, taken, JSON.stringify({ place, items: next })))
				log.warn('A rule watch ran longer than its hold, so its state was not stored', { tripId, kind })
			return report
		}
		catch (error) {
			await states.letGo(tripId, kind, taken).catch(() => {})
			throw error
		}
	}

	const runScout = createStep({
		id: 'run-scout',
		inputSchema: watchInputSchema,
		outputSchema: z.object({
			reports: z.array(reportSchema),
		}),
		execute: async ({ inputData, mastra }) => {
			const { tripId, agent } = inputData
			const log = mastra.getLogger()
			try {
				if (isRuleKind(agent)) {
					return {
						reports: [await runRule(mastra as Mastra, log, agent, inputData)],
					}
				}
				// A schedule's input is stored data: only a scout may be run from it.
				if (!isScout(agent)) {
					log.warn('A watch names an agent that is not a scout and does nothing', { agent, tripId })
					return { reports: [] }
				}
				const run = await mastra.getAgent(agent).generate('Do today\'s check for this trip.', {
					requestContext: tripContext(tripId),
					memory: { resource: `trip:${tripId}`, thread: `${agent}:trip:${tripId}` },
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
				const { report } = await offer(mastra as Mastra, log, tripId, agent, usableFindings(run.object.findings))
				return {
					reports: [report],
				}
			}
			catch (error) {
				log.error('A watch\'s run failed', { agentId: agent, tripId, error })
				return {
					reports: [
						{
							agent,
							found: 0,
							told: 0,
							error: error instanceof Error
								? error.message
								: 'unknown error',
						},
					],
				}
			}
		},
	})

	/** One run checks one trip with one scout or by one rule. A trip's watches are schedules of it, see `watches.ts`. */
	return createWorkflow({
		id: WATCH_WORKFLOW,
		inputSchema: watchInputSchema,
		outputSchema: z.object({
			reports: z.array(reportSchema),
		}),
	})
		.then(runScout)
		.commit()
}

export const scoutTrip = createScoutTrip({
	ledger: createDatabaseFindingLedger(database),
	states: createDatabaseWatchStates(database),
	forecast: getForecast,
	hazards: hazardsNear,
	zone: zoneAt,
	tell: tellTrip,
	record: tripRecord(knowledge, process.env.MASTRA_ORGANIZATION_ID, message => console.warn(message)),
	now: Date.now,
})
