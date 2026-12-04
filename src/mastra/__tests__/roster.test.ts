import { describe, expect, it } from 'vitest'
import { accommodation } from '../agents/accommodation'
import { budget } from '../agents/budget'
import { concierge } from '../agents/concierge'
import { dealWatch } from '../agents/deal-watch'
import { destinationResearch } from '../agents/destination-research'
import { eventScout } from '../agents/event-scout'
import { flights } from '../agents/flights'
import { food } from '../agents/food'
import { itinerary } from '../agents/itinerary'
import { transport } from '../agents/transport'
import { fleet } from '../fleet'
import { askAgentTool } from '../tools/ask-agent-tool'

const agents = [
	concierge,
	flights,
	destinationResearch,
	transport,
	itinerary,
	accommodation,
	food,
	budget,
	eventScout,
	dealWatch,
]

describe('the fleet', () => {
	it('has an agent for every entry of the roster and no other', () => {
		expect(agents.map(agent => agent.id).sort()).toEqual(Object.keys(fleet).sort())
	})

	it('lets only the concierge start other agents, so no agent calls back or onward', async () => {
		for (const agent of agents) {
			const tools = Object.keys(await agent.listTools())
			const starts = tools.filter(tool => ['ask_agent', 'plan_trip', 'watch_trip'].includes(tool))
			expect(starts, agent.id).toEqual(agent.id === 'concierge'
				? ['ask_agent', 'plan_trip', 'watch_trip']
				: [])
		}
	})

	it('lets the concierge answer when the sun sets itself, and gives the same sum to those who plan around daylight', async () => {
		const holders = []
		for (const agent of agents) {
			if ('solar_times' in await agent.listTools())
				holders.push(agent.id)
		}

		expect(holders.sort()).toEqual(['concierge', 'destination-research', 'itinerary'])
		expect(await concierge.getInstructions()).toContain('one call to solar_times and no other agent')
	})

	it('gives the timetable to those who plan ways by public transport', async () => {
		const holders = []
		for (const agent of agents) {
			if ('search_transit' in await agent.listTools())
				holders.push(agent.id)
		}

		expect(holders.sort()).toEqual(['accommodation', 'itinerary', 'transport'])
	})

	it('gives ratings to those who recommend places, with the rule that no rating is not a low one', async () => {
		const holders = []
		for (const agent of agents) {
			if ('place_details' in await agent.listTools()) {
				holders.push(agent.id)
				const instructions = await agent.getInstructions()
				expect(instructions).toContain('at most 8 in one answer')
				expect(instructions).toContain('never a low rating')
				expect(instructions).toContain('with its count and its source')
			}
		}

		expect(holders.sort()).toEqual([
			'accommodation',
			'destination-research',
			'food',
			'itinerary',
		])
	})

	it('keeps the planner behind plan_trip, where its plan is checked', async () => {
		const check = (agent: string) => askAgentTool.inputSchema!['~standard'].validate({ agent, request: 'Plan Lisbon' })

		expect(await check('itinerary')).toHaveProperty('issues')
		expect(await check('transport')).not.toHaveProperty('issues')
	})
})
