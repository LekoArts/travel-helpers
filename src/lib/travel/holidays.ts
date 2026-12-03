import { z } from 'zod'

export interface GlobalHoliday {
	date: string
	localName: string
	name: string
	countryCode: string
	fixed: boolean
	global: boolean
	counties: string[] | null
	launchYear: number | null
	types: string[]
}

/**
 * Filter the "global" (non-regional) holidays from the https://date.nager.at/API response
 */
export function filterGlobalHolidays(holidays: GlobalHoliday[]): GlobalHoliday[] {
	return holidays.filter(holiday => holiday.global)
}

export const STATE_NAME_TO_CODE: Record<string, GermanStateCodes> = {
	'Baden-Württemberg': 'bw',
	'Bayern': 'by',
	'Berlin': 'be',
	'Brandenburg': 'bb',
	'Bremen': 'hb',
	'Hamburg': 'hh',
	'Hessen': 'he',
	'Mecklenburg-Vorpommern': 'mv',
	'Niedersachsen': 'ni',
	'Nordrhein-Westfalen': 'nw',
	'Rheinland-Pfalz': 'rp',
	'Saarland': 'sl',
	'Sachsen': 'sn',
	'Sachsen-Anhalt': 'st',
	'Schleswig-Holstein': 'sh',
	'Thüringen': 'th',
}

export const GermanStateCodeSchema = z.enum([
	'bw',
	'by',
	'be',
	'bb',
	'hb',
	'hh',
	'he',
	'mv',
	'ni',
	'nw',
	'rp',
	'sl',
	'sn',
	'st',
	'sh',
	'th',
])

const GermanStateFieldsSchema = z.object({
	bw: z.union([
		z.literal('1'),
		z.literal('0'),
	]),
	by: z.union([
		z.literal('1'),
		z.literal('0'),
	]),
	be: z.union([
		z.literal('1'),
		z.literal('0'),
	]),
	bb: z.union([
		z.literal('1'),
		z.literal('0'),
	]),
	hb: z.union([
		z.literal('1'),
		z.literal('0'),
	]),
	hh: z.union([
		z.literal('1'),
		z.literal('0'),
	]),
	he: z.union([
		z.literal('1'),
		z.literal('0'),
	]),
	mv: z.union([
		z.literal('1'),
		z.literal('0'),
	]),
	ni: z.union([
		z.literal('1'),
		z.literal('0'),
	]),
	nw: z.union([
		z.literal('1'),
		z.literal('0'),
	]),
	rp: z.union([
		z.literal('1'),
		z.literal('0'),
	]),
	sl: z.union([
		z.literal('1'),
		z.literal('0'),
	]),
	sn: z.union([
		z.literal('1'),
		z.literal('0'),
	]),
	st: z.union([
		z.literal('1'),
		z.literal('0'),
	]),
	sh: z.union([
		z.literal('1'),
		z.literal('0'),
	]),
	th: z.union([
		z.literal('1'),
		z.literal('0'),
	]),
})

type GermanStateCodes = z.infer<typeof GermanStateCodeSchema>

export const GermanHolidaySchema = z.object({
	date: z.string(),
	fname: z.string(),
	all_states: z.union([
		z.literal('1'),
		z.literal('0'),
	]),
	comment: z.string(),
	augsburg: z.string().nullable(),
	katholisch: z.string().nullable(),
}).extend(GermanStateFieldsSchema.shape)

export type GermanHoliday = z.infer<typeof GermanHolidaySchema>

/**
 * Filter the local holidays that are celebrated in a specific state in Germany (including nationwide holidays)
 */
export function filterLocalGermanHolidays(holidays: GermanHoliday[], state: GermanStateCodes): GermanHoliday[] {
	return holidays.filter(holiday => holiday.all_states === '1' || holiday[state] === '1')
}
