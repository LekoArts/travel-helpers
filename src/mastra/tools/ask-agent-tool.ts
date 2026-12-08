import type { FleetAgentId } from '../fleet'
import { RequestContext } from '@mastra/core/request-context'
import { createTool } from '@mastra/core/tools'
import { z } from 'zod'
import { memoryOwner, narrowTraveler, setTraveler } from '../../lib/trips/access'
import { fleet } from '../fleet'
import { knowledgeBrief } from '../knowledge-brief'
import { keepPosted } from '../progress'
import { currentTraveler } from '../traveler'

// The itinerary agent answers with a plan for code to check, so it is only run by `plan_trip`.
const specialists = (Object.keys(fleet) as FleetAgentId[]).filter(id => fleet[id].role === 'specialist' && id !== 'itinerary')

/**
 * Ask another agent of the fleet for work. The other agent runs on its own
 * thread, for the same person and at most the asker's own trip, so it never
 * holds more Knowledge than the asker does. That limits what it can look up,
 * not what the asker chooses to write into the request.
 */
export const askAgentTool = createTool({
	id: 'ask-agent-tool',
	description: `Ask a specialist agent to do a job and get its answer. Takes a few minutes. Agents:\n${specialists.map(id => `- ${id}: ${fleet[id].description}`).join('\n')}`,
	inputSchema: z.object({
		agent: z.enum(specialists as [FleetAgentId, ...FleetAgentId[]]),
		request: z.string().min(1).describe('Everything the agent needs: places, dates, where the trip starts, preferences. It does not see this conversation.'),
		place: z.string().min(1).max(200).optional().describe('The town or city the request is about, with its country, such as "Lisbon, Portugal". Give it whenever the request is about one place: the agent then gets what Knowledge holds on it with the request and starts faster.'),
	}),
	background: { enabled: true, timeoutMs: 600_000 },
	execute: async ({ agent, request, place }, { mastra, requestContext, abortSignal }) => {
		const asker = requestContext && currentTraveler(requestContext)
		if (!asker || !mastra)
			return { status: 'error' as const, errorMessage: 'Asking another agent only works in a conversation with a traveler.' }
		// In a trip's post the other agent works on that trip. In a DM it works
		// on none, until a DM can say which of the person's trips it is about.
		const traveler = narrowTraveler(asker, asker.tripId)
		if (!traveler)
			return { status: 'error' as const, errorMessage: 'This conversation is not allowed to work on its trip.' }

		const stopPosting = keepPosted(mastra, requestContext, { what: `${agent} is working on it`, usually: '3–5 minutes' })
		try {
			const peerContext = new RequestContext()
			setTraveler(peerContext, traveler)
			const owner = memoryOwner(traveler)
			const answer = await mastra.getAgent(agent).generate(`${request}${await knowledgeBrief(agent, traveler, place)}`, {
				requestContext: peerContext,
				memory: { resource: owner, thread: `${agent}:${owner}` },
				abortSignal,
				// Research takes many searches. The default step limit ends before the write-up.
				maxSteps: 30,
			})
			if (!answer.text.trim())
				return { status: 'error' as const, errorMessage: `${agent} stopped before writing an answer.` }
			return {
				status: 'success' as const,
				result: { agent, answer: answer.text },
			}
		}
		catch (error) {
			return {
				status: 'error' as const,
				errorMessage: `${agent} could not finish: ${error instanceof Error
					? error.message
					: 'unknown error'}`,
			}
		}
		finally {
			stopPosting()
		}
	},
})
