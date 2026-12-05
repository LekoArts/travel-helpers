import { z } from 'zod'

export const COST_CATEGORIES = [
	'getting there',
	'getting around',
	'stay',
	'food',
	'activities',
	'other',
] as const

export const costSchema = z.object({
	label: z.string().min(1),
	category: z.enum(COST_CATEGORIES),
	amount: z.number().nonnegative().describe('What it costs once, for everyone it covers, in its own currency'),
	currency: z.string().length(3).describe('ISO 4217 code, for example "EUR"'),
	times: z.number().positive().describe('How often it is paid: nights, days, tickets. 1 when it is paid once'),
	estimate: z.boolean().describe('True unless a page showed this price for these dates'),
})
export type Cost = z.infer<typeof costSchema>

export interface CostSum {
	currency: string
	total: number
	/** How much of the total rests on estimates rather than prices a page showed. */
	estimated: number
	perPerson: number
	perDay: number
	byCategory: Partial<Record<Cost['category'], number>>
	/** Every cost in the sum's currency, largest first. */
	lines: { label: string, category: Cost['category'], total: number, estimate: boolean }[]
}

const cents = (amount: number): number => Math.round(amount * 100) / 100

/**
 * Add up what a trip costs in one currency. `unitsPerEuro` says how many units
 * of each currency one euro buys; the euro itself needs no entry.
 */
export function addUp(costs: Cost[], { currency, travelers, days, unitsPerEuro }: { currency: string, travelers: number, days: number, unitsPerEuro: Record<string, number> }): CostSum {
	const rate = (code: string): number => {
		const units = code.toUpperCase() === 'EUR'
			? 1
			: unitsPerEuro[code.toUpperCase()]
		if (!units || units <= 0)
			throw new Error(`No exchange rate for ${code.toUpperCase()}`)
		return units
	}
	const lines = costs
		.map(cost => ({
			label: cost.label,
			category: cost.category,
			total: cost.amount * cost.times / rate(cost.currency) * rate(currency),
			estimate: cost.estimate,
		}))
		.sort((a, b) => b.total - a.total)
	const sum = (of: typeof lines): number => of.reduce((total, line) => total + line.total, 0)
	const total = sum(lines)
	const byCategory: CostSum['byCategory'] = {}
	for (const category of COST_CATEGORIES) {
		const inIt = lines.filter(line => line.category === category)
		if (inIt.length > 0)
			byCategory[category] = cents(sum(inIt))
	}
	return {
		currency: currency.toUpperCase(),
		total: cents(total),
		estimated: cents(sum(lines.filter(line => line.estimate))),
		perPerson: cents(total / travelers),
		perDay: cents(total / days),
		byCategory,
		lines: lines.map(line => ({
			...line,
			total: cents(line.total),
		})),
	}
}

/** A sum with the rates it was converted at and the day they are from. */
export interface DatedSum extends CostSum {
	unitsPerEuro: Record<string, number>
	ratesFrom: string
	rounding: string
}

/**
 * Add up costs at one set of rates from one day. A currency the rates do not
 * hold has no entry, and the sum fails naming it.
 */
export function addUpAt(costs: Cost[], { currency, travelers, days }: { currency: string, travelers: number, days: number }, rates: { date: string, eur: Record<string, number> }): DatedSum {
	const codes = [
		...new Set([
			currency,
			...costs.map(cost => cost.currency),
		].map(code => code.toUpperCase())),
	].filter(code => code !== 'EUR')
	const unitsPerEuro = Object.fromEntries(codes.flatMap((code) => {
		const rate = rates.eur[code.toLowerCase()]
		return rate
			? [
					[code, rate] as const,
				]
			: []
	}))
	return {
		...addUp(costs, {
			currency,
			travelers,
			days,
			unitsPerEuro,
		}),
		unitsPerEuro,
		ratesFrom: rates.date,
		rounding: 'Each sum is rounded to cents by itself, so the parts need not add up to the total exactly.',
	}
}
