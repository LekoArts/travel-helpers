import type { Mastra } from '@mastra/core/mastra'
import type { RequestContext } from '@mastra/core/request-context'
import type { CountryCode } from '../../lib/travel/country-list'
import type { Candidate } from '../../lib/trips/candidates'
import type { Checked, Plan } from '../../lib/trips/plan'
import type { Gathered } from '../../lib/trips/planning'
import { createStep, createWorkflow } from '@mastra/core/workflows'
import { z } from 'zod'
import { distanceKm } from '../../lib/travel/airports'
import { getEuroRates } from '../../lib/travel/currency'
import { getForecast } from '../../lib/travel/forecast'
import { getGlobalHolidays } from '../../lib/travel/holidays'
import { stopHours } from '../../lib/travel/hours'
import { findLocation } from '../../lib/travel/places'
import { travelTimes } from '../../lib/travel/routes'
import { connectionFor } from '../../lib/travel/transit'
import { getWeatherData } from '../../lib/travel/weather'
import { memoryOwner } from '../../lib/trips/access'
import { candidateSchema, MAX_CANDIDATES, mergeCandidates, rankCandidates, researchSchema, visitedStops } from '../../lib/trips/candidates'
import { addUpAt, costSchema } from '../../lib/trips/costs'
import { eachAtOnce, issueSchema, limitsSchema, measureAndCheck, planSchema, planText, provisionalSchema, repairRequest } from '../../lib/trips/plan'
import { dayWeather, draftRequest, forecastReaches, shorterDays, tripDays } from '../../lib/trips/planning'
import { knowledgeBrief } from '../knowledge-brief'
import { currentTraveler } from '../traveler'

export const PLAN_WORKFLOW = 'plan-trip'

export const planInputSchema = z.object({
	request: z.string().min(1),
	/** The place the trip goes to, as a map would find it. */
	destination: z.string().min(1),
	limits: limitsSchema,
	interests: z.array(z.string()).default([]),
	/** Places the travelers named as visited. Nothing is assumed visited. */
	visited: z.array(z.string()).default([]),
	/** Whether places they have been to are left out. */
	wantNew: z.boolean().default(false),
	budget: z.object({
		amount: z.number().positive(),
		currency: z.string().length(3),
		travelers: z.number().int().positive(),
	}).optional(),
})
type PlanInput = z.infer<typeof planInputSchema>

const weatherDaySchema = z.object({
	date: z.string(),
	conditions: z.string(),
	highC: z.number(),
	lowC: z.number(),
	rainMm: z.number(),
	flags: z.array(z.string()),
})
const holidaySchema = z.object({
	date: z.string(),
	name: z.string(),
})
/** A branch that failed hands on nothing and says in `note` what the plan goes without. */
const note = z.string().nullable()
const researchedSchema = z.object({
	candidates: z.array(candidateSchema),
	note,
})
const weatherSchema = z.object({
	days: z.array(weatherDaySchema),
	usual: z.string().nullable(),
	note,
})
const holidaysSchema = z.object({
	holidays: z.array(holidaySchema),
	note,
})
const gatheredSchema = z.object({
	candidates: z.array(candidateSchema),
	days: z.array(weatherDaySchema),
	usual: z.string().nullable(),
	holidays: z.array(holidaySchema),
	notConsidered: z.array(z.string()),
})
const draftSchema = z.object({ plan: planSchema })
const checkedSchema = z.object({
	plan: planSchema,
	issues: z.array(issueSchema),
	/** Stops whose opening hours nobody could confirm. */
	provisional: z.array(provisionalSchema),
})
const repairedSchema = checkedSchema.extend({
	/** Whether the planner was sent back once to mend what code found. */
	repaired: z.boolean(),
})
const sumSchema = z.object({
	currency: z.string(),
	total: z.number(),
	estimated: z.number(),
	perPerson: z.number(),
	perDay: z.number(),
	byCategory: z.record(z.string(), z.number()),
	lines: z.array(z.object({
		label: z.string(),
		category: z.string(),
		total: z.number(),
		estimate: z.boolean(),
	})),
	ratesFrom: z.string(),
	rounding: z.string(),
	/** What the travelers said they want to spend, in the sum's currency. */
	budget: z.number(),
	withinBudget: z.boolean(),
})
export const plannedSchema = repairedSchema.extend({
	/** Set when the request named a budget and the costs could be added up. */
	costs: sumSchema.nullable(),
	/** What the plan could not take into account, because a lookup failed. */
	notConsidered: z.array(z.string()),
})

/** What a step hands an agent: who the run is for, and when it has been called off. */
interface Run { mastra: Mastra, requestContext: RequestContext, runId: string, abortSignal: AbortSignal }

/** The agents a run asks, each in a thread of its own for that run. */
const ASKED = ['itinerary', 'destination-research', 'budget'] as const
type Asked = typeof ASKED[number]

/** Every thread a run may have made, with the agent whose memory holds it. */
export function planThreads(runId: string): { agent: Asked, thread: string }[] {
	return ASKED.map(agent => ({ agent, thread: `${agent}:${runId}` }))
}

/** The Knowledge tools that only read. A run asked for `readOnly` gets these and none that write. */
export const KNOWLEDGE_READS = [
	'knowledge_list',
	'knowledge_search',
	'knowledge_read',
	'knowledge_activity',
]

const CODE_MODE_TOOL = 'execute_typescript'

/**
 * Ask one agent for an answer of a given shape, for the traveler the run was started for.
 * `readOnly` leaves the agent its own tools and Knowledge's reading ones: what it
 * read on the web while planning cannot reach a page.
 */
async function ask<T>({ mastra, requestContext, runId, abortSignal }: Run, agent: Asked, question: string, schema: z.ZodType<T>, { readOnly = false, short, place }: { readOnly?: boolean, short?: (answer: T) => string | undefined, place?: string } = {}): Promise<T> {
	const traveler = currentTraveler(requestContext)
	if (!traveler)
		throw new Error('A plan is written for a traveler')
	// What Knowledge holds goes with the first question only: a repair asks the same thread again.
	const brief = place
		? await knowledgeBrief(agent, traveler, place)
		: ''
	const asked = mastra.getAgent(agent)
	// A read-only run gets its direct tools and the Knowledge reads, without Code Mode: the plan benchmarks measured research that way.
	const activeTools = readOnly
		? [
				...Object.keys(await asked.listTools({ requestContext })).filter(tool => tool !== CODE_MODE_TOOL),
				...KNOWLEDGE_READS,
			]
		: undefined
	const generate = (prompt: string, tools: string[] | undefined, maxSteps: number) => asked.generate(prompt, {
		requestContext,
		...(tools && { activeTools: tools }),
		// One thread per run: two plans written at once do not read each other's drafts.
		memory: {
			resource: memoryOwner(traveler),
			thread: `${agent}:${runId}`,
		},
		abortSignal,
		maxSteps,
		structuredOutput: { schema },
	})
	let run: Awaited<ReturnType<typeof generate>>
	try {
		run = await generate(`${question}${brief}`, activeTools, 30)
	}
	catch (error) {
		// One slip in a long answer ("38:38" for a time) would throw away minutes of work.
		// The agent gets the refusal, our own words, and sends the answer again, with no tools.
		const refused = error instanceof Error && /Structured output validation failed/.test(error.message) && !abortSignal.aborted
		if (!refused)
			throw error
		run = await generate(`Your answer was refused: ${error.message}\nSend the whole answer again with that fixed. Change nothing else.`, [], 2)
	}
	// Checked here as well: of the answer, what an agent read on the web gets no further than these fields.
	const answer = schema.safeParse(run.object)
	if (!answer.success)
		throw new Error(`The ${agent} agent ended without a usable answer`)
	// An agent sometimes works out a whole answer and then sends only its first line. It still has
	// what it found in its thread, so it is asked once for the rest, with no tools.
	const missing = short?.(answer.data)
	if (!missing || abortSignal.aborted)
		return answer.data
	const again = schema.safeParse((await generate(`${missing} Send the whole answer again, complete.`, [], 2)).object)
	return again.success
		? again.data
		: answer.data
}

/** How far from the destination a candidate's position may be and still be taken as that place. */
const CANDIDATE_WITHIN_KM = 40

/**
 * Candidates with positions where research had none. Research often names a place without
 * looking it up, and the planner then spends minutes finding each one. The map's answer is
 * taken only when it found the place itself, near the destination; otherwise the position
 * stays null.
 */
async function located(candidates: Candidate[], destination: string, signal: AbortSignal): Promise<Candidate[]> {
	const unplaced = candidates.flatMap((candidate, i) => candidate.lat === null || candidate.lon === null
		? [i]
		: [])
	if (unplaced.length === 0)
		return candidates
	const centre = await findLocation(destination).catch(() => undefined)
	if (!centre)
		return candidates
	const placed = [...candidates]
	await eachAtOnce(unplaced, async (i) => {
		const candidate = placed[i]!
		const found = await findLocation(`${candidate.name}, ${destination}`).catch(() => undefined)
		const itself = found && !found.unsure && !(found.lat === centre.lat && found.lon === centre.lon)
		if (itself && distanceKm(found, centre) <= CANDIDATE_WITHIN_KM) {
			placed[i] = {
				...candidate,
				lat: found.lat,
				lon: found.lon,
			}
		}
	}, signal)
	return placed
}

/** A branch of the gathering: what it found, or nothing and a note. A run that was called off still ends. */
async function branch<T extends { note: string | null }>(run: Run, without: T, find: () => Promise<T>): Promise<T> {
	try {
		return await find()
	}
	catch (error) {
		if (run.abortSignal.aborted)
			throw error
		run.mastra.getLogger().warn('A plan goes without something that could not be looked up', { error, without: without.note })
		return without
	}
}

const research = createStep({
	id: 'research',
	inputSchema: planInputSchema,
	outputSchema: researchedSchema,
	execute: async ({ inputData: { request, destination, limits, interests }, mastra, requestContext, runId, abortSignal }) => {
		const run = {
			mastra,
			requestContext,
			runId,
			abortSignal,
		}
		return branch<z.infer<typeof researchedSchema>>(run, { candidates: [], note: 'Places could not be researched, so the plan rests on what the planner found itself.' }, async () => {
			const days = tripDays(limits).length
			const wanted = Math.min(MAX_CANDIDATES, days * 15)
			const { candidates } = await ask(run, 'destination-research', `Find places worth a visit for a day plan of ${destination}, ${limits.startDate} to ${limits.endDate}. Return candidates only, no write-up: around ${wanted} of them, sights and activities first, some places to eat.

Start from what Knowledge holds on the place: it comes below when code could read it, otherwise read the place's page before any lookup. What it holds comes first: return each place it names with source knowledge, and with the hours under "Hours confirmed" as openingHours with hoursSource official. Then fill what is missing: find_places with rank notable for sights, the travel guide, the web. Take positions, Wikidata ids, opening hours and counts from find_places unchanged; leave a field null when you do not have it. Write nothing to Knowledge in this run.${interests.length > 0
	? `\n\nThe travelers' interests: ${interests.join(', ')}.`
	: ''}\n\nWhat the travelers asked for:\n${request}`, researchSchema, {
				readOnly: true,
				place: destination,
				short: ({ candidates }) => candidates.length < wanted / 3
					? `Your answer holds ${candidates.length} of the around ${wanted} candidates asked for.`
					: undefined,
			})
			return {
				candidates: await located(candidates.slice(0, MAX_CANDIDATES), destination, abortSignal),
				note: null,
			}
		})
	},
})

const weather = createStep({
	id: 'weather',
	inputSchema: planInputSchema,
	outputSchema: weatherSchema,
	execute: async ({ inputData: { destination, limits }, mastra, requestContext, runId, abortSignal }) => {
		const run = {
			mastra,
			requestContext,
			runId,
			abortSignal,
		}
		return branch<z.infer<typeof weatherSchema>>(run, { days: [], usual: null, note: 'The weather could not be looked up.' }, async () => {
			const place = await findLocation(destination)
			if (!place)
				return { days: [], usual: null, note: `The map does not know "${destination}", so the weather is not in the plan.` }
			abortSignal.throwIfAborted()
			// A forecast is asked for only when it can reach the trip. Past that, past years say what is usual.
			const forecast = forecastReaches(limits.startDate)
				? await getForecast(place, limits.startDate, limits.endDate)
				: undefined
			const days = forecast?.available
				? forecast.days.map(dayWeather)
				: []
			if (days.length === tripDays(limits).length)
				return { days, usual: null, note: null }
			abortSignal.throwIfAborted()
			const { historical } = await getWeatherData(place.lat, place.lon, limits.startDate, limits.endDate)
			return {
				days,
				usual: `highs around ${Math.round(historical.avgHighTemp)} °C, lows around ${Math.round(historical.avgLowTemp)} °C, rain on ${Math.round(historical.rainyDaysPercentage)} % of days, sun on ${Math.round(historical.sunnyDaysPercentage)} %.`,
				note: null,
			}
		})
	},
})

const holidays = createStep({
	id: 'holidays',
	inputSchema: planInputSchema,
	outputSchema: holidaysSchema,
	execute: async ({ inputData: { destination, limits }, mastra, requestContext, runId, abortSignal }) => {
		const run = {
			mastra,
			requestContext,
			runId,
			abortSignal,
		}
		return branch<z.infer<typeof holidaysSchema>>(run, { holidays: [], note: 'Public holidays could not be looked up.' }, async () => {
			// The country the travelers named, else the one the map puts the destination in.
			const country = (limits.countryCode ?? (await findLocation(destination))?.countryCode)?.toUpperCase()
			if (!country)
				return { holidays: [], note: `The country of "${destination}" is not known, so public holidays are not in the plan.` }
			abortSignal.throwIfAborted()
			const years = [
				...new Set([limits.startDate, limits.endDate].map(day => Number(day.slice(0, 4)))),
			]
			const found = (await Promise.all(years.map(year => getGlobalHolidays(country as CountryCode, year)))).flat()
			return {
				holidays: found
					.filter(holiday => holiday.date >= limits.startDate && holiday.date <= limits.endDate)
					.map(holiday => ({ date: holiday.date, name: holiday.name })),
				note: null,
			}
		})
	},
})

/** What was gathered as one: each place once, in the order the planner should read them. Code only. */
const rank = createStep({
	id: 'rank',
	inputSchema: z.object({ research: researchedSchema, weather: weatherSchema, holidays: holidaysSchema }),
	outputSchema: gatheredSchema,
	execute: async ({ inputData, getInitData }) => {
		const { interests, visited, wantNew } = getInitData<PlanInput>()
		return {
			candidates: rankCandidates(mergeCandidates([inputData.research.candidates]), { interests, visited, wantNew }),
			days: inputData.weather.days,
			usual: inputData.weather.usual,
			holidays: inputData.holidays.holidays,
			notConsidered: [inputData.research.note, inputData.weather.note, inputData.holidays.note].filter(said => said !== null),
		}
	},
})

/** The request as the planner gets it, the same for the draft and for the mending. */
function asked(input: PlanInput, gathered: Gathered): string {
	return `${draftRequest(input.request, input.limits, gathered)}${input.wantNew && input.visited.length > 0
		? `\n\nThe travelers have been to these and want places new to them. Leave them out: ${input.visited.map(name => `"${name}"`).join(', ')}.`
		: ''}`
}

/** A plan with everything code found wrong with it, places the travelers did not want again included. */
async function checked(plan: Plan, input: PlanInput, signal: AbortSignal): Promise<Checked & { plan: Plan }> {
	const found = await measureAndCheck(plan, input.limits, travelTimes, signal, stopHours, connectionFor)
	return input.wantNew
		? {
				...found,
				issues: [
					...found.issues,
					...visitedStops(found.plan, input.visited),
				],
			}
		: found
}

const draft = createStep({
	id: 'draft',
	inputSchema: gatheredSchema,
	outputSchema: draftSchema,
	execute: async ({ inputData, getInitData, mastra, requestContext, runId, abortSignal }) => ({
		plan: await ask({
			mastra,
			requestContext,
			runId,
			abortSignal,
		}, 'itinerary', asked(getInitData<PlanInput>(), inputData), planSchema, { place: getInitData<PlanInput>().destination }),
	}),
})

const check = createStep({
	id: 'check',
	inputSchema: draftSchema,
	outputSchema: checkedSchema,
	execute: async ({ inputData: { plan }, getInitData, abortSignal }) => checked(plan, getInitData<PlanInput>(), abortSignal),
})

/** One way back to the planner, and no more: what is still wrong after it goes to the travelers as it is. */
const repair = createStep({
	id: 'repair',
	inputSchema: checkedSchema,
	outputSchema: repairedSchema,
	execute: async ({ inputData: { plan, issues, provisional }, getInitData, getStepResultAsync, mastra, requestContext, runId, abortSignal }) => {
		const kept = {
			plan,
			issues,
			provisional,
			repaired: false,
		}
		if (!issues.some(issue => issue.severity === 'error'))
			return kept
		const input = getInitData<PlanInput>()
		try {
			// A day with too much way in it comes with an order that code measured as shorter. A suggestion: the plan is checked again either way.
			const shorter = await shorterDays(plan, issues, async points => (await travelTimes(points, 'walk')).minutes, abortSignal)
			// The request is given again: the mending does not lean on what the thread remembers.
			const mended = await ask({
				mastra,
				requestContext,
				runId,
				abortSignal,
			}, 'itinerary', repairRequest(asked(input, await getStepResultAsync(rank)), plan, issues, shorter), planSchema)
			return {
				...await checked(mended, input, abortSignal),
				repaired: true,
			}
		}
		catch (error) {
			// A run that was called off is not a plan to keep.
			if (abortSignal.aborted)
				throw error
			mastra.getLogger().warn('A plan could not be mended and is kept with its problems', { error })
			return kept
		}
	},
})

/** What the plan costs, when the travelers named a budget. The agent names the costs; code adds them up. */
const cost = createStep({
	id: 'cost',
	inputSchema: repairedSchema,
	outputSchema: plannedSchema,
	execute: async ({ inputData, getInitData, getStepResultAsync, mastra, requestContext, runId, abortSignal }) => {
		const { budget, limits, destination } = getInitData<PlanInput>()
		const { notConsidered } = await getStepResultAsync(rank)
		if (!budget)
			return { ...inputData, costs: null, notConsidered }
		try {
			const days = tripDays(limits).length
			const { costs } = await ask({
				mastra,
				requestContext,
				runId,
				abortSignal,
			}, 'budget', `Name what this day plan of ${destination} costs ${budget.travelers} ${budget.travelers === 1
				? 'traveler'
				: 'travelers'} over ${days} ${days === 1
				? 'day'
				: 'days'}: entry to each stop, each meal, getting around, and a stay only when the plan names the place by name. Getting there, and a stay the travelers only mention or have not chosen, are not part of it. Return the costs only, each in its own currency; do not add or convert, code does that. Mark a cost as an estimate unless a page showed its price for these dates.\n\nThe plan:\n${planText(inputData.plan)}`, z.object({
				costs: z.array(costSchema),
			}), { place: destination })
			abortSignal.throwIfAborted()
			const sum = addUpAt(costs, { currency: budget.currency, travelers: budget.travelers, days }, await getEuroRates())
			return {
				...inputData,
				costs: {
					currency: sum.currency,
					total: sum.total,
					estimated: sum.estimated,
					perPerson: sum.perPerson,
					perDay: sum.perDay,
					byCategory: sum.byCategory,
					lines: sum.lines,
					ratesFrom: sum.ratesFrom,
					rounding: sum.rounding,
					budget: budget.amount,
					withinBudget: sum.total <= budget.amount,
				},
				notConsidered,
			}
		}
		catch (error) {
			if (abortSignal.aborted)
				throw error
			mastra.getLogger().warn('The costs of a plan could not be added up', { error })
			return {
				...inputData,
				costs: null,
				notConsidered: [...notConsidered, 'The costs could not be worked out, so the plan is not held against the budget.'],
			}
		}
	},
})

/**
 * Write a trip's day plan: gather places, weather and holidays at once, put
 * the places in order, have the plan drafted, measure and check it, send it
 * back once when it cannot work, and add up what it costs when a budget was named.
 */
export const planTrip = createWorkflow({
	id: PLAN_WORKFLOW,
	inputSchema: planInputSchema,
	outputSchema: plannedSchema,
})
	.parallel([research, weather, holidays])
	.then(rank)
	.then(draft)
	.then(check)
	.then(repair)
	.then(cost)
	.commit()
