import type { Traveler } from '../../lib/trips/access'
import { RequestContext } from '@mastra/core/request-context'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { setTraveler } from '../../lib/trips/access'
import { planSchema } from '../../lib/trips/plan'
import { planTripTool, removeNotes } from '../tools/plan-trip-tool'
import { planThreads } from '../workflows/plan-trip'

// The checked plans of a test file are its own, in memory: files run side by side, and one on disk gets locked.
vi.mock('../../lib/db', async () => {
	const { createClient } = await import('@libsql/client')
	return {
		database: createClient({ url: ':memory:' }),
	}
})

const findLocation = vi.hoisted(() => vi.fn())
vi.mock('../../lib/travel/places', async original => ({
	...await original<typeof import('../../lib/travel/places')>(),
	findLocation,
}))

const inPost: Traveler = {
	personId: 'alice',
	name: 'Alice',
	place: 'trip',
	tripId: 't1',
	tripIds: ['t1'],
}
const input = {
	request: 'Two easy days in Lisbon.',
	destination: 'Lisbon, Portugal',
	interests: [],
	visited: [],
	wantNew: false,
	limits: { startDate: '2027-03-13', endDate: '2027-03-14', fixed: [] },
}

/** A fleet whose plan run is set up when `ready` is called, and ends as `start` says. `running` are plans already under way. */
function fleetWith(start: () => Promise<unknown>, running: { runId: string, resourceId?: string, createdAt: Date }[] = []) {
	let ready!: () => void
	const setUp = new Promise<void>(resolve => (ready = resolve))
	const run = {
		runId: 'run-1',
		start: vi.fn(start),
		cancel: vi.fn(async () => {}),
	}
	const deleteThread = vi.fn(async (_thread: string) => {})
	const warn = vi.fn()
	const createRun = vi.fn(async (_options?: { resourceId?: string }) => {
		await setUp
		return run
	})
	const listWorkflowRuns = vi.fn(async (_query: { resourceId?: string }) => ({ runs: running, total: running.length }))
	const mastra = {
		getLogger: () => ({ warn }),
		getWorkflow: () => ({ createRun, listWorkflowRuns }),
		getAgent: () => ({
			getMemory: async () => ({ deleteThread }),
		}),
	}
	return {
		mastra,
		run,
		createRun,
		listWorkflowRuns,
		deleteThread,
		warn,
		ready,
	}
}

function plan(mastra: unknown, abortSignal?: AbortSignal, traveler: Traveler = inPost, asked: Parameters<NonNullable<typeof planTripTool.execute>>[0] = input as never) {
	const requestContext = new RequestContext()
	setTraveler(requestContext, traveler)
	return planTripTool.execute!(asked, { mastra, requestContext, abortSignal } as never) as Promise<{ status: string, errorMessage?: string, result?: { planId: string | null, plan: string, hoursNotConfirmed: string[], openByGoogleOnly: string[], cannotWork: string[] } }>
}

/** The working notes of every agent a run asks: research, the planner and the costs. */
const notes = planThreads('run-1').map(({ thread }) => thread).sort()
const removed = (fleet: ReturnType<typeof fleetWith>) => fleet.deleteThread.mock.calls.map(([thread]) => thread).sort()

describe('plan_trip', () => {
	afterEach(() => {
		vi.useRealTimers()
	})

	it('stops a run that takes longer than twelve minutes, says so, and removes its notes', async () => {
		vi.useFakeTimers()
		let end!: (done: unknown) => void
		const fleet = fleetWith(() => new Promise(resolve => (end = resolve)))
		// As a run does: it ends once it was told to stop, and not before.
		fleet.run.cancel.mockImplementation(async () => end({ status: 'canceled' }))
		const answer = plan(fleet.mastra)
		fleet.ready()
		// No waiting on the clock here: it would move the time the run was started at.
		await vi.advanceTimersByTimeAsync(0)
		expect(fleet.run.start).toHaveBeenCalled()

		await vi.advanceTimersByTimeAsync(12 * 60_000 - 1)
		expect(fleet.run.cancel).not.toHaveBeenCalled()
		await vi.advanceTimersByTimeAsync(1)
		expect(fleet.run.cancel).toHaveBeenCalledTimes(1)

		expect(await answer).toMatchObject({
			status: 'error',
			errorMessage: expect.stringContaining('longer than 12 minutes'),
		})
		await vi.waitFor(() => expect(removed(fleet)).toEqual(notes))
	})

	it('refuses a trip of more days than one plan covers, and starts nothing', async () => {
		const fleet = fleetWith(async () => ({ status: 'success' }))
		const requestContext = new RequestContext()
		setTraveler(requestContext, inPost)
		const ask = (endDate: string) => planTripTool.execute!({
			...input,
			limits: { ...input.limits, startDate: '2027-03-01', endDate },
		}, { mastra: fleet.mastra, requestContext } as never)
		expect(await ask('2027-04-30')).toMatchObject({
			status: 'error',
			errorMessage: expect.stringContaining('60 days'),
		})
		expect(fleet.createRun).not.toHaveBeenCalled()
		fleet.ready()
		expect(await ask('2027-04-29')).not.toMatchObject({
			errorMessage: expect.stringContaining('60 days'),
		})
		expect(fleet.createRun).toHaveBeenCalledTimes(1)
	})

	it('turns hours on the clock at home into the destination\'s before the run sees them, and drops what falls outside the trip', async () => {
		findLocation.mockResolvedValue({ timezone: 'Asia/Taipei' })
		const fleet = fleetWith(async () => ({ status: 'success' }))
		fleet.ready()
		const requestContext = new RequestContext()
		setTraveler(requestContext, inPost)
		const at = (date: string, name: string, timezone?: string) => ({
			name,
			date,
			start: '12:00',
			end: '20:00',
			...(timezone && { timezone }),
		})
		await planTripTool.execute!({
			...input,
			destination: 'Taipei, Taiwan',
			limits: {
				startDate: '2027-03-13',
				endDate: '2027-03-14',
				fixed: [
					at('2027-03-13', 'Work', 'Europe/Berlin'),
					at('2027-03-14', 'Work', 'Europe/Berlin'),
					at('2027-03-14', 'Dinner'),
				],
			},
		}, { mastra: fleet.mastra, requestContext } as never)

		expect(findLocation).toHaveBeenCalledWith('Taipei, Taiwan')
		const [started] = fleet.run.start.mock.calls[0] as unknown as [{ inputData: { limits: { fixed: unknown[] } } }]
		expect(started.inputData.limits.fixed).toEqual([
			{
				name: 'Work',
				date: '2027-03-13',
				start: '19:00',
				end: '23:59',
			},
			{
				name: 'Work',
				date: '2027-03-14',
				start: '00:00',
				end: '03:00',
			},
			{
				name: 'Work',
				date: '2027-03-14',
				start: '19:00',
				end: '23:59',
			},
			{
				name: 'Dinner',
				date: '2027-03-14',
				start: '12:00',
				end: '20:00',
			},
		])
	})

	it('starts nothing when a clock cannot be read, and asks for no place when every time is the destination\'s', async () => {
		const fleet = fleetWith(async () => ({ status: 'success' }))
		fleet.ready()
		const requestContext = new RequestContext()
		setTraveler(requestContext, inPost)
		const ask = (timezone: string) => planTripTool.execute!({
			...input,
			limits: {
				...input.limits,
				fixed: [
					{
						name: 'Work',
						date: '2027-03-13',
						start: '09:00',
						end: '17:00',
						timezone,
					},
				],
			},
		}, { mastra: fleet.mastra, requestContext } as never)

		findLocation.mockResolvedValue({ timezone: 'Europe/Lisbon' })
		expect(await ask('Europe/Nowhere')).toMatchObject({
			status: 'error',
			errorMessage: expect.stringContaining('another clock'),
		})
		findLocation.mockRejectedValue(new Error('down'))
		expect(await ask('Europe/Berlin')).toMatchObject({
			status: 'error',
			errorMessage: expect.stringContaining('another clock'),
		})
		findLocation.mockResolvedValue({ timezone: '' })
		expect(await ask('Europe/Berlin')).toMatchObject({
			status: 'error',
			errorMessage: expect.stringContaining('another clock'),
		})
		expect(fleet.createRun).not.toHaveBeenCalled()

		findLocation.mockClear()
		await plan(fleet.mastra)
		expect(findLocation).not.toHaveBeenCalled()
		expect(fleet.createRun).toHaveBeenCalledTimes(1)
	})

	it('starts no plan that was called off while its run was being set up', async () => {
		const fleet = fleetWith(async () => ({ status: 'success' }))
		const caller = new AbortController()
		const answer = plan(fleet.mastra, caller.signal)
		await vi.waitFor(() => expect(fleet.createRun).toHaveBeenCalled())
		caller.abort()
		fleet.ready()

		expect(await answer).toMatchObject({
			status: 'error',
			errorMessage: expect.stringContaining('called off'),
		})
		expect(fleet.run.start).not.toHaveBeenCalled()
		await vi.waitFor(() => expect(removed(fleet)).toEqual(notes))
	})

	it('tags the run with its trip, or with the person in a DM', async () => {
		const fleet = fleetWith(async () => ({
			status: 'failed',
			error: new Error('x'),
		}))
		fleet.ready()
		await plan(fleet.mastra)
		expect(fleet.createRun).toHaveBeenLastCalledWith({ resourceId: 'trip:t1' })
		expect(fleet.listWorkflowRuns).toHaveBeenLastCalledWith(expect.objectContaining({ resourceId: 'trip:t1', status: 'running' }))

		await plan(fleet.mastra, undefined, {
			personId: 'alice',
			name: 'Alice',
			place: 'dm',
			tripIds: ['t1'],
		})
		expect(fleet.createRun).toHaveBeenLastCalledWith({ resourceId: 'dm:alice' })
	})

	it('starts no second plan while one runs for the trip', async () => {
		const fleet = fleetWith(async () => ({ status: 'success' }), [
			{
				runId: 'earlier',
				resourceId: 'trip:t1',
				createdAt: new Date(Date.now() - 60_000),
			},
		])
		fleet.ready()
		expect(await plan(fleet.mastra)).toMatchObject({
			status: 'error',
			errorMessage: expect.stringContaining('already being worked out'),
		})
		expect(fleet.createRun).not.toHaveBeenCalled()
	})

	it('does not count a run left running by a server that died long ago', async () => {
		const fleet = fleetWith(async () => ({
			status: 'failed',
			error: new Error('x'),
		}), [
			{
				runId: 'stale',
				resourceId: 'trip:t1',
				createdAt: new Date(Date.now() - 16 * 60_000),
			},
		])
		fleet.ready()
		await plan(fleet.mastra)
		expect(fleet.createRun).toHaveBeenCalled()
	})

	it('does not ask for a run when it was called off before', async () => {
		const fleet = fleetWith(async () => ({ status: 'success' }))
		expect(await plan(fleet.mastra, AbortSignal.abort())).toMatchObject({ status: 'error' })
		expect(fleet.createRun).not.toHaveBeenCalled()
	})

	it('stops the run when it is called off under way, and listens no longer once it ended', async () => {
		let end!: (done: unknown) => void
		const fleet = fleetWith(() => new Promise(resolve => (end = resolve)))
		const caller = new AbortController()
		const answer = plan(fleet.mastra, caller.signal)
		fleet.ready()
		await vi.waitFor(() => expect(fleet.run.start).toHaveBeenCalled())
		caller.abort()
		expect(fleet.run.cancel).toHaveBeenCalledTimes(1)
		end({ status: 'canceled' })

		expect(await answer).toMatchObject({
			status: 'error',
			errorMessage: expect.stringContaining('stopped before it was finished'),
		})
		await vi.waitFor(() => expect(removed(fleet)).toEqual(notes))
	})

	it('does not stop a run that ended before it was called off', async () => {
		const fleet = fleetWith(async () => ({
			status: 'failed',
			error: new Error('planner broke'),
		}))
		const caller = new AbortController()
		fleet.ready()
		await plan(fleet.mastra, caller.signal)
		caller.abort()
		expect(fleet.run.cancel).not.toHaveBeenCalled()
	})

	it('answers with an error, not a throw, when the run cannot be set up', async () => {
		const fleet = fleetWith(async () => ({ status: 'success' }))
		fleet.createRun.mockRejectedValueOnce(new Error('no storage'))
		expect(await plan(fleet.mastra)).toMatchObject({
			status: 'error',
			errorMessage: expect.stringContaining('no storage'),
		})
		expect(fleet.deleteThread).not.toHaveBeenCalled()
	})

	it('keeps its answer when the working notes cannot be removed', async () => {
		const fleet = fleetWith(async () => ({
			status: 'failed',
			error: new Error('planner broke'),
		}))
		fleet.deleteThread.mockRejectedValueOnce(new Error('memory down'))
		fleet.ready()
		expect(await plan(fleet.mastra)).toMatchObject({
			status: 'error',
			errorMessage: expect.stringContaining('planner broke'),
		})
		await vi.waitFor(() => expect(fleet.warn).toHaveBeenCalled())
	})

	const checked = {
		plan: {
			days: [
				{
					date: '2027-03-13',
					theme: 'Baixa',
					stops: [
						{
							name: 'Rossio',
							kind: 'sight',
							start: '10:00',
							end: '11:00',
							lat: 38.7139,
							lon: -9.1394,
							arriveBy: null,
							fixed: false,
							note: '',
							openingHours: null,
							hoursSource: 'none',
						},
					],
				},
			],
			assumptions: [],
			unknowns: [],
		},
		issues: [],
		provisional: [
			{
				date: '2027-03-13',
				name: 'Rossio',
				start: '10:00',
				end: '11:00',
			},
		],
		repaired: false,
		costs: null,
		notConsidered: [],
	}

	it('keeps no plan for saving when it was called off just as the run ended well', async () => {
		const caller = new AbortController()
		const fleet = fleetWith(async () => {
			caller.abort()
			return { status: 'success', result: checked }
		})
		fleet.ready()
		expect(await plan(fleet.mastra, caller.signal)).toEqual({ status: 'error', errorMessage: 'The plan was called off.' })
	})

	it('keeps a checked plan for its trip and hands out the id to save it by', async () => {
		const { plans } = await import('../../lib/trips/plans')
		const fleet = fleetWith(async () => ({ status: 'success', result: checked }))
		fleet.ready()
		const answer = await plan(fleet.mastra)
		expect(answer.status).toBe('success')
		const kept = await plans.find(answer.result!.planId!)
		expect(kept).toMatchObject({ tripId: 't1', plan: checked.plan, provisional: checked.provisional })
	})

	it('plans only the days asked for and keeps the other days of the earlier plan, with what was found on them', async () => {
		const { plans } = await import('../../lib/trips/plans')
		const saturday = checked.plan.days[0]!
		const sunday = {
			...saturday,
			date: '2027-03-14',
			theme: 'Alfama',
			stops: [
				{ ...saturday.stops[0]!, name: 'Sé' },
			],
		}
		const earlierId = await plans.keep('t1', {
			plan: planSchema.parse({
				days: [saturday, sunday],
				assumptions: [],
				unknowns: [],
			}),
			issues: [
				{ severity: 'warning' as const, date: '2027-03-13', message: 'Saturday note' },
				{ severity: 'warning' as const, date: '2027-03-14', message: 'old Sunday note' },
			],
			provisional: [
				{
					date: '2027-03-13',
					name: 'Rossio',
					start: '10:00',
					end: '11:00',
				},
			],
		})
		const monday = {
			...saturday,
			date: '2027-03-15',
			theme: 'Lapa',
			stops: [
				{ ...saturday.stops[0]!, name: 'Estrela' },
			],
		}
		const fleet = fleetWith(async () => ({
			status: 'success',
			result: {
				...checked,
				plan: {
					...checked.plan,
					days: [sunday, monday],
				},
				provisional: [],
			},
		}))
		fleet.ready()
		const answer = await plan(fleet.mastra, undefined, inPost, {
			...input,
			keep: earlierId,
			limits: { startDate: '2027-03-14', endDate: '2027-03-15', fixed: [] },
		})
		expect(answer.status).toBe('success')
		const told = (fleet.run.start.mock.calls[0] as unknown as [{ inputData: { request: string } }])[0].inputData.request
		expect(told).toContain('2027-03-13: Rossio')
		expect(told).not.toContain('2027-03-14: Sé')
		const merged = await plans.find(answer.result!.planId!)
		expect(merged!.plan.days.map(day => day.date)).toEqual(['2027-03-13', '2027-03-14', '2027-03-15'])
		expect(merged!.issues.map(issue => issue.message)).toEqual(['Saturday note'])
		expect(merged!.provisional).toEqual([
			{
				date: '2027-03-13',
				name: 'Rossio',
				start: '10:00',
				end: '11:00',
			},
		])
		expect(merged!.plan.assumptions.at(-1)).toMatch(/^2027-03-13 kept from the plan checked on \d{4}-\d{2}-\d{2}\.$/)
	})

	it('takes the new days from the asked dates, not from what the planner wrote, and keeps the earlier plan\'s caveats', async () => {
		const { plans } = await import('../../lib/trips/plans')
		const saturday = checked.plan.days[0]!
		const day = (date: string, name: string) => ({
			...saturday,
			date,
			stops: [
				{ ...saturday.stops[0]!, name },
			],
		})
		const earlierId = await plans.keep('t1', {
			plan: planSchema.parse({
				days: [
					day('2027-03-13', 'Rossio'),
					day('2027-03-14', 'Sé'),
					day('2027-03-15', 'Old Monday'),
				],
				assumptions: ['Hotel near Rossio'],
				unknowns: ['Whether Ramiro takes walk-ins'],
			}),
			issues: [],
			provisional: [],
		})
		// Asked to redo the 14th and 15th; the planner rewrote the 13th too and left out the 15th.
		const fleet = fleetWith(async () => ({
			status: 'success',
			result: {
				...checked,
				plan: {
					...checked.plan,
					days: [
						day('2027-03-13', 'Rewritten Saturday'),
						day('2027-03-14', 'Estrela'),
					],
				},
				provisional: [],
				costs: {
					currency: 'EUR',
					total: 90,
					estimated: 90,
					perPerson: 90,
					perDay: 45,
					byCategory: {},
					lines: [],
					ratesFrom: '2026-12-07',
					rounding: '',
					budget: 600,
					withinBudget: true,
				},
			},
		}))
		fleet.ready()

		const answer = await plan(fleet.mastra, undefined, inPost, {
			...input,
			keep: earlierId,
			limits: { startDate: '2027-03-14', endDate: '2027-03-15', fixed: [] },
		})

		const merged = await plans.find(answer.result!.planId!)
		expect(merged!.plan.days.map(d => [d.date, d.stops[0]!.name])).toEqual([
			['2027-03-13', 'Rossio'],
			['2027-03-14', 'Estrela'],
		])
		expect(merged!.plan.assumptions).toContainEqual(expect.stringMatching(/^The planner also wrote 2027-03-13, which was not asked for; left out\.$/))
		expect(merged!.plan.assumptions).toContainEqual(expect.stringMatching(/: Hotel near Rossio$/))
		expect(merged!.plan.unknowns).toContainEqual(expect.stringMatching(/: Whether Ramiro takes walk-ins$/))
		// The sum priced the Saturday that was left out, so it is no sum of this plan.
		const result = answer.result as unknown as { costs: unknown, notConsidered: string[] }
		expect(result.costs).toBeNull()
		expect(result.notConsidered).toContainEqual(expect.stringContaining('a day that was not asked for'))
	})

	it('says a sum covers only the new days when others are kept, and gives no verdict on the whole budget', async () => {
		const { plans } = await import('../../lib/trips/plans')
		const saturday = checked.plan.days[0]!
		const earlierId = await plans.keep('t1', {
			plan: planSchema.parse({
				days: [
					saturday,
					{ ...saturday, date: '2027-03-14' },
				],
				assumptions: [],
				unknowns: [],
			}),
			issues: [],
			provisional: [],
		})
		const fleet = fleetWith(async () => ({
			status: 'success',
			result: {
				...checked,
				plan: {
					...checked.plan,
					days: [
						{ ...saturday, date: '2027-03-14' },
					],
				},
				provisional: [],
				costs: {
					currency: 'EUR',
					total: 90,
					estimated: 90,
					perPerson: 90,
					perDay: 90,
					byCategory: {},
					lines: [],
					ratesFrom: '2026-12-07',
					rounding: '',
					budget: 600,
					withinBudget: true,
				},
			},
		}))
		fleet.ready()

		const answer = await plan(fleet.mastra, undefined, inPost, {
			...input,
			keep: earlierId,
			limits: { startDate: '2027-03-14', endDate: '2027-03-14', fixed: [] },
		})

		expect((answer.result as unknown as { costs: unknown }).costs).toMatchObject({
			total: 90,
			withinBudget: undefined,
			onlyFor: expect.stringContaining('2027-03-14 to 2027-03-14'),
		})
	})

	it('drops a day the planner wrote outside the asked dates even when no earlier day is kept, and does not stack provenance', async () => {
		const { withKeptDays } = await import('../../lib/trips/plans')
		const saturday = checked.plan.days[0]!
		const earlier = {
			tripId: 't1',
			madeAt: Date.parse('2026-12-01T10:00:00Z'),
			issues: [],
			provisional: [],
			plan: planSchema.parse({
				days: [saturday],
				assumptions: ['2027-03-12 kept from the plan checked on 2026-11-30.', 'From the plan checked on 2026-11-30: Hotel near Rossio'],
				unknowns: [],
			}),
		}
		const fresh = {
			plan: planSchema.parse({
				days: [
					saturday,
					{ ...saturday, date: '2027-03-14' },
				],
				assumptions: [],
				unknowns: [],
			}),
			issues: [],
			provisional: [],
		}

		const all = withKeptDays(fresh, earlier, { startDate: '2027-03-13', endDate: '2027-03-13' })
		expect(all.plan.days.map(day => day.date)).toEqual(['2027-03-13'])
		expect(all.plan.assumptions).toEqual(['The planner also wrote 2027-03-14, which was not asked for; left out.'])

		const some = withKeptDays({
			...fresh,
			plan: planSchema.parse({
				...fresh.plan,
				days: [
					{ ...saturday, date: '2027-03-14' },
				],
			}),
		}, earlier, { startDate: '2027-03-14', endDate: '2027-03-14' })
		expect(some.plan.assumptions).toEqual([
			'2027-03-13 kept from the plan checked on 2026-12-01.',
			'From the plan checked on 2026-11-30: Hotel near Rossio',
		])
	})

	it('refuses to keep days from a plan made for another trip', async () => {
		const { plans } = await import('../../lib/trips/plans')
		const theirs = await plans.keep('someone-else', {
			plan: planSchema.parse(checked.plan),
			issues: [],
			provisional: [],
		})
		const fleet = fleetWith(async () => ({ status: 'success', result: checked }))
		fleet.ready()
		expect(await plan(fleet.mastra, undefined, inPost, { ...input, keep: theirs })).toMatchObject({
			status: 'error',
			errorMessage: expect.stringContaining('another trip'),
		})
		expect(fleet.run.start).not.toHaveBeenCalled()
	})

	it('tells the concierge which stops are open by Google Maps alone, apart from those nobody settled', async () => {
		const [rossio] = checked.plan.days[0]!.stops
		const stop = (name: string, start: string, end: string) => ({
			...rossio!,
			name,
			start,
			end,
			hoursSource: 'google',
		})
		const fleet = fleetWith(async () => ({
			status: 'success',
			result: {
				...checked,
				plan: {
					...checked.plan,
					days: [
						{
							...checked.plan.days[0]!,
							// Rossio has no hours. Google settled the museum's, and could not settle the tower's for these hours.
							stops: [
								rossio,
								stop('Museu do Carmo', '11:30', '12:30'),
								stop('Torre', '14:00', '15:00'),
								// Google found the palace closed, and the one repair left it where it was.
								stop('Palácio', '16:00', '17:00'),
							],
						},
					],
				},
				issues: [
					...checked.issues,
					{
						severity: 'error',
						kind: 'closed',
						date: '2027-03-13',
						name: 'Palácio',
						start: '16:00',
						message: '"Palácio" is closed for some or all of 16:00 to 17:00 on Saturday 2027-03-13, by Google Maps. place_details gives its hours.',
					},
				],
				provisional: [
					...checked.provisional,
					{
						date: '2027-03-13',
						name: 'Torre',
						start: '14:00',
						end: '15:00',
					},
				],
			},
		}))
		fleet.ready()

		const { result } = await plan(fleet.mastra)

		expect(result!.openByGoogleOnly).toEqual([
			expect.stringContaining('Museu do Carmo'),
		])
		expect(result!.openByGoogleOnly.join()).not.toMatch(/Rossio|Torre|Palácio/)
		expect(result!.cannotWork.join()).toContain('Palácio')
		expect(result!.hoursNotConfirmed).toEqual([
			expect.stringContaining('Rossio'),
			expect.stringContaining('Torre'),
		])
		expect(result!.hoursNotConfirmed.join()).not.toContain('Museu do Carmo')
		// Whose word it is stands on the stop's own line too, and no hours text with it.
		expect(result!.plan).toMatch(/Museu do Carmo.*Google Maps/)
	})

	it('hands out no id in a DM, where there is no trip to save a plan on', async () => {
		const fleet = fleetWith(async () => ({ status: 'success', result: checked }))
		fleet.ready()
		const answer = await plan(fleet.mastra, undefined, {
			personId: 'alice',
			name: 'Alice',
			place: 'dm',
			tripIds: [],
		})
		expect(answer).toMatchObject({
			status: 'success',
			result: {
				planId: null,
				plan: expect.stringContaining('Rossio'),
			},
		})
	})
})

describe('removing a plan\'s working notes', () => {
	it('waits for the observer to finish its notes on a thread before deleting it', async () => {
		const order: string[] = []
		const omEngine = Promise.resolve({
			waitForBuffering: vi.fn(async (thread: string) => {
				await new Promise(resolve => setTimeout(resolve, 5))
				order.push(`observed ${thread}`)
			}),
		})
		const deleteThread = vi.fn(async (thread: string) => {
			order.push(`deleted ${thread}`)
		})
		const mastra = {
			getAgent: () => ({
				getMemory: async () => ({ omEngine, deleteThread }),
			}),
			getLogger: () => ({
				warn: vi.fn(),
			}),
		}

		await removeNotes(mastra as never, 'run-1')

		for (const thread of notes) {
			const observed = order.indexOf(`observed ${thread}`)
			expect(observed).toBeGreaterThanOrEqual(0)
			expect(observed).toBeLessThan(order.indexOf(`deleted ${thread}`))
		}
		expect((await omEngine).waitForBuffering).toHaveBeenCalledWith(notes[0], null, 60_000)
	})

	it('deletes the notes of an agent whose memory has no observer, without a warning', async () => {
		const warn = vi.fn()
		const deleteThread = vi.fn(async () => {})
		const mastra = {
			getAgent: () => ({
				getMemory: async () => ({ deleteThread }),
			}),
			getLogger: () => ({ warn }),
		}

		await removeNotes(mastra as never, 'run-1')

		expect(deleteThread).toHaveBeenCalledTimes(notes.length)
		expect(warn).not.toHaveBeenCalled()
	})
})
