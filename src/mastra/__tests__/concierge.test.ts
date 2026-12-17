import { describe, expect, it, vi } from 'vitest'
import { concierge, jobStartedAndSaid, whereYouAre } from '../agents/concierge'

vi.mock('../knowledge', async importOriginal => ({
	...await importOriginal<typeof import('../knowledge')>(),
	orgId: 'org_1',
}))

const people = [
	{ id: 'ada', name: 'Ada', discordId: '111' },
	{ id: 'ben', name: 'Ben', discordId: '222' },
]

describe('whereYouAre', () => {
	it('tells a trip post how to recognise each member, not who wrote first', () => {
		const text = whereYouAre({
			personId: 'ada',
			name: 'Ada',
			place: 'trip',
			tripId: 't1',
			tripIds: ['t1'],
		}, people)
		expect(text).toContain('authorId 111 is Ada, profile travelers/ada')
		expect(text).toContain('authorId 222 is Ben, profile travelers/ben')
		expect(text).not.toContain('You are talking to')
	})

	it('names the trip page a trip post keeps its facts on', () => {
		const text = whereYouAre({
			personId: 'ada',
			name: 'Ada',
			place: 'trip',
			tripId: 't1',
			tripIds: ['t1'],
		}, [])
		expect(text).toContain('This trip\'s page in Knowledge is trip:org_1:t1.')
	})

	it('offers no profile to write when the trip has no known members', () => {
		const text = whereYouAre({
			personId: 'ada',
			name: 'Ada',
			place: 'trip',
			tripId: 't1',
			tripIds: ['t1'],
		}, [])
		expect(text).toContain('forum post of one trip')
		expect(text).not.toContain('profile')
	})

	it('names only the person in a private conversation', () => {
		const text = whereYouAre({
			personId: 'ada',
			name: 'Ada',
			place: 'dm',
			tripIds: [],
		}, people)
		expect(text).toContain('travelers/ada')
		expect(text).not.toContain('Ben')
		expect(text).not.toContain('authorId')
	})

	it('keeps what was set for one trip on the trip and needs unspoken in a trip post', () => {
		const text = whereYouAre({
			personId: 'ada',
			name: 'Ada',
			place: 'trip',
			tripId: 't1',
			tripIds: ['t1'],
		}, people)
		expect(text).toContain('one that would hold on another trip too')
		expect(text).toContain('goes on the trip, not on a profile')
		expect(text).toContain('never repeat it here')
		expect(text).not.toContain('what they picked, booked or paid, add it')
	})

	it('says nothing on a run without a traveler', () => {
		expect(whereYouAre(undefined, people)).toBe('')
	})
})

describe('concierge rules', () => {
	it('has steps enough to read, write and still answer', async () => {
		const options = await concierge.getDefaultOptions()
		expect(options.maxSteps).toBe(30)
	})

	it('puts trip facts on the trip and only stated, lasting facts on a profile', async () => {
		const text = await concierge.getInstructions()
		expect(text).toContain('everything booked, chosen or set for this trip')
		expect(text).toContain('never add an interest, a need or a fact they did not state')
		expect(text).toContain('Nothing that belongs to one trip goes there.')
	})

	it('saves a change of dates on the trip at once and moves the watches with it', async () => {
		const text = await concierge.getInstructions()
		expect(text).toContain('write it on the trip\'s page in that same turn, before anything else')
		expect(text).toContain('start each again with the new dates')
	})

	it('knows today, counts from it, and leaves distances to be measured', async () => {
		const text = await concierge.getInstructions()
		expect(text).toMatch(/Today is \w+day \d{1,2} \w+ \d{4}\./)
		expect(text).toContain('Never judge from your own estimate whether places are too far apart')
		expect(text).toContain('never say again that the job is under way')
		expect(text).toContain('Never present as settled what the travelers have not chosen')
	})
})

describe('jobStartedAndSaid', () => {
	const step = (text: string, tools: string[], content: Array<{ type: string }> = []) =>
		({
			text,
			toolCalls: tools.map(toolName => ({ toolName })),
			content,
		})

	it('ends the turn once a job is started and the traveler was told', () => {
		expect(jobStartedAndSaid({
			steps: [
				step('Transport is on it, 3 to 5 minutes.', ['ask_agent', 'ask_agent']),
			],
		})).toBe(true)
		expect(jobStartedAndSaid({
			steps: [
				step('Planning the days, about 10 minutes.', ['plan_trip']),
			],
		})).toBe(true)
	})

	it('goes on when nothing was said, another tool was called, or the start failed', () => {
		expect(jobStartedAndSaid({
			steps: [
				step('', ['ask_agent']),
			],
		})).toBe(false)
		expect(jobStartedAndSaid({
			steps: [
				step('Checking.', ['ask_agent', 'weather']),
			],
		})).toBe(false)
		expect(jobStartedAndSaid({
			steps: [
				step('Checking.', []),
			],
		})).toBe(false)
		expect(jobStartedAndSaid({
			steps: [
				step('Transport is on it.', ['ask_agent'], [
					{ type: 'tool-error' },
				]),
			],
		})).toBe(false)
	})
})
