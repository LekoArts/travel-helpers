import type { CountryCode } from './country-list'
import { z } from 'zod'
import { DAY_MS } from '../cache'
import { cachedJson } from './lookup'

const MAX_AGE_MS = 7 * DAY_MS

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

export type GermanHoliday = z.infer<typeof GermanHolidayFieldsSchema>

const GermanHolidayFieldsSchema = z.object({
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

const GermanHolidayListSchema = z.object({
	status: z.literal('success'),
	feiertage: z.array(GermanHolidayFieldsSchema),
})

const GlobalHolidaySchema = z.object({
	date: z.string(),
	localName: z.string(),
	name: z.string(),
	countryCode: z.string(),
	fixed: z.boolean(),
	global: z.boolean(),
	counties: z.array(z.string()).nullable(),
	launchYear: z.number().nullable(),
	types: z.array(z.string()),
})

/**
 * Filter the local holidays that are celebrated in a specific state in Germany (including nationwide holidays)
 */
export function filterLocalGermanHolidays(holidays: GermanHoliday[], state: GermanStateCodes): GermanHoliday[] {
	return holidays.filter(holiday => holiday.all_states === '1' || holiday[state] === '1')
}

/** Every German public holiday the provider knows for the current year. */
export async function getGermanHolidays(): Promise<GermanHoliday[]> {
	const year = new Date().getUTCFullYear()
	const { data } = await cachedJson({
		provider: 'feiertage',
		key: `v2:de:${year}`,
		maxAgeMs: MAX_AGE_MS,
		url: 'https://get.api-feiertage.de/',
		schema: GermanHolidayListSchema,
	})
	return data.feiertage
}

/** The public holidays of one country and year. */
export async function getGlobalHolidays(countryCode: CountryCode, year: number): Promise<GlobalHoliday[]> {
	const { data } = await cachedJson({
		provider: 'nager',
		key: `v2:${countryCode}:${year}`,
		maxAgeMs: MAX_AGE_MS,
		url: `https://date.nager.at/api/v3/PublicHolidays/${year}/${countryCode}`,
		schema: z.array(GlobalHolidaySchema),
	})
	return data
}
