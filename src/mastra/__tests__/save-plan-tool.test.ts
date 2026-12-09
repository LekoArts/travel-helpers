import type { Traveler } from '../../lib/trips/access'
import type { CheckedPlan } from '../../lib/trips/plans'
import type { RecordKnowledge } from '../../lib/trips/record'
import { createClient } from '@libsql/client'
import { RequestContext } from '@mastra/core/request-context'
import { describe, expect, it, vi } from 'vitest'
import { setTraveler } from '../../lib/trips/access'
import { createDatabasePlanStore, PLAN_KEPT_MS, planPage } from '../../lib/trips/plans'
import { tripRecord } from '../../lib/trips/record'
import { createSavePlanTool } from '../tools/save-plan-tool'

vi.mock('../../lib/db', async () => {
	const { createClient } = await import('@libsql/client')
	return {
		database: createClient({ url: ':memory:' }),
	}
})

const inPost: Traveler = {
	personId: 'alice',
	name: 'Alice',
	place: 'trip',
	tripId: 't1',
	tripIds: ['t1'],
}
const inDm: Traveler = {
	personId: 'alice',
	name: 'Alice',
	place: 'dm',
	tripIds: ['t1'],
}

const stop = {
	kind: 'sight' as const,
	lat: 38.71,
	lon: -9.14,
	fixed: false,
	note: '',
	openingHours: null,
	hoursSource: 'none' as const,
}
const checked: CheckedPlan = {
	plan: {
		days: [
			{
				date: '2027-03-13',
				theme: 'Baixa and Chiado',
				stops: [
					{
						...stop,
						name: 'Rossio',
						start: '10:00',
						end: '10:30',
						arriveBy: null,
					},
					{
						...stop,
						name: 'Museu Arqueológico do Carmo',
						start: '10:45',
						end: '12:00',
						arriveBy: 'walk',
						openingHours: 'Mo-Sa 10:00-18:00',
						hoursSource: 'map',
						note: 'Buy the ticket at the door.',
					},
					{
						...stop,
						name: 'Bonjardim',
						kind: 'meal',
						start: '20:00',
						end: '21:30',
						arriveBy: 'transit',
						fixed: true,
					},
				],
			},
		],
		assumptions: ['The hotel is near Rossio.'],
		unknowns: ['Whether the museum takes cards.'],
	},
	issues: [
		{ severity: 'warning', date: '2027-03-13', message: 'The way to Bonjardim has no timetable.' },
	],
	provisional: [
		{
			date: '2027-03-13',
			name: 'Rossio',
			start: '10:00',
			end: '10:30',
		},
	],
}

const MADE = Date.UTC(2026, 11, 4, 9)

function setUp(now = () => MADE) {
	const store = createDatabasePlanStore(createClient({ url: ':memory:' }), now)
	const upsertPage = vi.fn(async (_input: { scope: string, path: string, name: string, body?: string }) => ({
		page: { id: 'page-1' },
		status: 'created' as const,
	}))
	const knowledge = {
		upsertPage,
		addNote: vi.fn(),
	} as unknown as RecordKnowledge
	const tool = createSavePlanTool(store, tripRecord(knowledge, 'org1'))
	const save = (planId: string, traveler: Traveler | null = inPost) => {
		const requestContext = new RequestContext()
		if (traveler)
			setTraveler(requestContext, traveler)
		return tool.execute!({ planId }, { requestContext } as never) as Promise<{ status: string, errorMessage?: string, result?: unknown }>
	}
	return { store, upsertPage, save }
}

describe('save_plan', () => {
	it('puts the stored plan on the trip of the post, as the page plan', async () => {
		const { store, upsertPage, save } = setUp()
		const planId = await store.keep('t1', checked)
		expect(await save(planId)).toEqual({
			status: 'success',
			result: { page: 'plan', checkedOn: '2026-12-04' },
		})
		expect(upsertPage).toHaveBeenCalledExactlyOnceWith({
			scope: 'trip:org1:t1',
			path: 'plan',
			name: 'Plan',
			body: `${planPage({ ...checked, tripId: 't1', madeAt: MADE })}\n\nPart of the trip [[trip:org1:t1]].`,
			author: 'fleet',
		})
	})

	it('knows no plan under an id nobody handed out', async () => {
		const { upsertPage, save } = setUp()
		expect(await save('no-such-plan')).toMatchObject({
			status: 'error',
			errorMessage: expect.stringContaining('no plan with that id for this trip'),
		})
		expect(upsertPage).not.toHaveBeenCalled()
	})

	it('refuses a plan made for another trip, with the same words as an unknown one', async () => {
		const { store, upsertPage, save } = setUp()
		const theirs = await store.keep('t2', checked)
		expect(await save(theirs)).toEqual(await save('no-such-plan'))
		expect(upsertPage).not.toHaveBeenCalled()
	})

	it('saves nothing outside a trip\'s post', async () => {
		const { store, upsertPage, save } = setUp()
		const planId = await store.keep('t1', checked)
		expect(await save(planId, inDm)).toMatchObject({
			status: 'error',
			errorMessage: expect.stringContaining('only works in the trip\'s forum post'),
		})
		expect(await save(planId, null)).toMatchObject({ status: 'error' })
		expect(upsertPage).not.toHaveBeenCalled()
	})

	it('forgets a plan after a week', async () => {
		let at = MADE
		const { store, upsertPage, save } = setUp(() => at)
		const planId = await store.keep('t1', checked)
		at = MADE + PLAN_KEPT_MS + 1
		expect(await save(planId)).toMatchObject({ status: 'error' })
		expect(upsertPage).not.toHaveBeenCalled()
	})

	it('says so when Knowledge refused the page, or is not set up', async () => {
		const { store, upsertPage, save } = setUp()
		const planId = await store.keep('t1', checked)
		upsertPage.mockRejectedValueOnce(new Error('403'))
		expect(await save(planId)).toEqual({ status: 'error', errorMessage: 'The plan could not be saved: 403' })

		const without = createSavePlanTool(store, tripRecord(undefined, undefined))
		const requestContext = new RequestContext()
		setTraveler(requestContext, inPost)
		expect(await without.execute!({ planId }, { requestContext } as never)).toMatchObject({
			status: 'error',
			errorMessage: expect.stringContaining('Knowledge is not set up'),
		})
	})
})

describe('a checked plan as a page', () => {
	const page = planPage({ ...checked, tripId: 't1', madeAt: MADE })

	it('has a section per day and a line per stop: time, place, way there, hours', () => {
		expect(page.split('\n').slice(0, 4)).toEqual([
			'## 2027-03-13: Baixa and Chiado',
			'- 10:00–10:30 Rossio · hours not confirmed',
			'- 10:45–12:00 Museu Arqueológico do Carmo · by walk · open Mo-Sa 10:00-18:00 (map) · Buy the ticket at the door.',
			'- 20:00–21:30 Bonjardim · by transit · booked',
		])
	})

	it('then says what the check found, what is not confirmed, assumed and unknown, and when it was checked', () => {
		expect(page.split('\n').slice(4)).toEqual([
			'## To know',
			'- The way to Bonjardim has no timetable.',
			'## Hours not confirmed',
			'- Rossio (2027-03-13, 10:00 to 10:30)',
			'## Assumed',
			'- The hotel is near Rossio.',
			'## Unknown',
			'- Whether the museum takes cards.',
			'',
			'Checked on 2026-12-04.',
		])
	})

	it('does not call a stop open when its hours could not be read', () => {
		const unread = planPage({
			...checked,
			provisional: [
				...checked.provisional,
				{
					date: '2027-03-13',
					name: 'Museu Arqueológico do Carmo',
					start: '10:45',
					end: '12:00',
				},
			],
			tripId: 't1',
			madeAt: MADE,
		})
		expect(unread).toContain('Museu Arqueológico do Carmo · by walk · hours not confirmed, given as Mo-Sa 10:00-18:00 (map)')
		expect(unread).not.toContain('· open Mo-Sa')
	})

	it('says whose word a stop\'s hours are, and lists the stops that are open by Google Maps alone', () => {
		const at = (name: string, start: string, end: string, extra: object = {}) => ({
			...stop,
			name,
			start,
			end,
			arriveBy: 'walk' as const,
			...extra,
		})
		const sourced = planPage({
			plan: {
				days: [
					{
						date: '2027-03-16',
						theme: 'Sources',
						stops: [
							at('Mapped', '09:00', '10:00', { openingHours: 'Mo-Su 08:00-20:00', hoursSource: 'map' }),
							at('Own page', '10:30', '11:30', { openingHours: 'Tu-Su 10:00-18:00', hoursSource: 'official' }),
							at('Googled', '12:00', '13:00', { hoursSource: 'google' }),
							at('Googled, unsettled', '13:30', '14:00', { hoursSource: 'google' }),
							at('Nobody', '14:30', '15:00'),
							at('Googled, closed', '15:30', '16:00', { hoursSource: 'google' }),
							at('Mapped, closed', '16:30', '17:00', { openingHours: 'Mo 10:00-12:00', hoursSource: 'map' }),
						],
					},
				],
				assumptions: [],
				unknowns: [],
			},
			// Still closed after the one repair: neither may be written as open.
			issues: [
				{
					severity: 'error' as const,
					kind: 'closed' as const,
					date: '2027-03-16',
					name: 'Googled, closed',
					start: '15:30',
					message: '"Googled, closed" is closed for some or all of 15:30 to 16:00 on Tuesday 2027-03-16, by Google Maps. place_details gives its hours.',
				},
				{
					severity: 'error' as const,
					kind: 'closed' as const,
					date: '2027-03-16',
					name: 'Mapped, closed',
					start: '16:30',
					message: '"Mapped, closed" is closed for some or all of 16:30 to 17:00 on Tuesday 2027-03-16. Its opening hours (from the map): Mo 10:00-12:00.',
				},
			],
			provisional: [
				{
					date: '2027-03-16',
					name: 'Googled, unsettled',
					start: '13:30',
					end: '14:00',
				},
				{
					date: '2027-03-16',
					name: 'Nobody',
					start: '14:30',
					end: '15:00',
				},
			],
			tripId: 't1',
			madeAt: MADE,
		})
		expect(sourced.split('\n')).toEqual([
			'## 2027-03-16: Sources',
			'- 09:00–10:00 Mapped · by walk · open Mo-Su 08:00-20:00 (map)',
			'- 10:30–11:30 Own page · by walk · open Tu-Su 10:00-18:00 (its own page)',
			'- 12:00–13:00 Googled · by walk · open by Google Maps, not by its own page',
			'- 13:30–14:00 Googled, unsettled · by walk · hours not confirmed, Google Maps did not settle them',
			'- 14:30–15:00 Nobody · by walk · hours not confirmed',
			'- 15:30–16:00 Googled, closed · by walk · closed at this time by Google Maps',
			'- 16:30–17:00 Mapped, closed · by walk · closed at this time',
			'## Cannot work as written',
			'- "Googled, closed" is closed for some or all of 15:30 to 16:00 on Tuesday 2027-03-16, by Google Maps. place_details gives its hours.',
			'- "Mapped, closed" is closed for some or all of 16:30 to 17:00 on Tuesday 2027-03-16. Its opening hours (from the map): Mo 10:00-12:00.',
			'## Hours not confirmed',
			'- Googled, unsettled (2027-03-16, 13:30 to 14:00)',
			'- Nobody (2027-03-16, 14:30 to 15:00)',
			'## Open by Google Maps alone',
			'- Googled (2027-03-16, 12:00 to 13:00)',
			'',
			'Checked on 2026-12-04.',
		])
	})

	it('does not call a stop open that a plan kept before closed findings named their stop found closed', () => {
		const old = planPage({
			plan: {
				days: [
					{
						date: '2027-03-16',
						theme: 'Kept earlier',
						stops: [
							{
								...stop,
								name: 'Googled, closed',
								start: '15:30',
								end: '16:00',
								arriveBy: 'walk' as const,
								hoursSource: 'google' as const,
							},
						],
					},
				],
				assumptions: [],
				unknowns: [],
			},
			// As the check wrote it then: no name and no start beside the message.
			issues: [
				{
					severity: 'error',
					kind: 'closed',
					date: '2027-03-16',
					message: '"Googled, closed" is closed for some or all of 15:30 to 16:00 on Tuesday 2027-03-16, by Google Maps. place_details gives its hours.',
				},
			],
			provisional: [],
			tripId: 't1',
			madeAt: MADE,
		})

		expect(old).toContain('closed at this time by Google Maps')
		expect(old).not.toContain('open by Google Maps')
		expect(old).not.toContain('Open by Google Maps alone')
	})

	it('leaves out a heading with nothing under it', () => {
		const bare = planPage({
			plan: { ...checked.plan, assumptions: [], unknowns: [] },
			issues: [],
			provisional: [],
			tripId: 't1',
			madeAt: MADE,
		})
		expect(bare).not.toContain('## Assumed')
		expect(bare).not.toContain('## To know')
		expect(bare).toContain('- 10:00–10:30 Rossio\n')
	})
})
