import type { Point } from './places'
import { z } from 'zod'
import { DAY_MS, HOUR_MS, httpFailure, LookupError, lookups } from '../cache'

const PROVIDER = 'open-meteo'
const values = z.array(z.number().nullable())
const sameLength = (lists: Record<string, unknown[]>) => Object.values(lists).every(list => list.length === lists.time!.length)

/** Open-Meteo answers a date it has no model run for with a 400 and this reason. */
const outOfRange = z.object({
	error: z.literal(true),
	reason: z.string().includes('out of allowed range'),
})

export interface Unavailable { available: false, reason: string }

/** Ask one of Open-Meteo's services. `undefined` for a date it does not reach. The answer is checked before it is stored. */
async function ask<T>(url: URL, schema: z.ZodType<T>, what: string): Promise<T | undefined> {
	const res = await fetch(url, {
		signal: AbortSignal.timeout(15_000),
	})
	const body: unknown = await res.json().catch(() => undefined)
	if (res.status === 400 && outOfRange.safeParse(body).success)
		return undefined
	if (!res.ok)
		throw httpFailure(PROVIDER, res.status, `Open-Meteo ${what} request failed (${res.status})`)
	const parsed = schema.safeParse(body)
	if (!parsed.success)
		throw new LookupError('upstream-invalid', PROVIDER, `Open-Meteo gave ${what} that cannot be read`)
	return parsed.data
}

function dayUrl(base: string, { lat, lon }: Point, date: string): URL {
	const url = new URL(base)
	url.searchParams.set('latitude', lat.toFixed(2))
	url.searchParams.set('longitude', lon.toFixed(2))
	url.searchParams.set('timezone', 'auto')
	url.searchParams.set('start_date', date)
	url.searchParams.set('end_date', date)
	return url
}

const known = (list: (number | null)[]) => list.filter((value): value is number => value !== null)
const round1 = (value: number) => Math.round(value * 10) / 10
const mean = (list: number[]) => list.reduce((sum, value) => sum + value, 0) / list.length

export const airSchema = z.object({
	hourly: z.object({
		time: z.array(z.string()).min(1),
		european_aqi: values,
		pm2_5: values,
		uv_index: values,
	}).refine(sameLength, 'The lists differ in length'),
})

/** The European air quality index in words. Its bands are 20 wide up to 100. */
export function airBand(aqi: number): string {
	return [
		'good',
		'fair',
		'moderate',
		'poor',
		'very poor',
	][Math.floor(Math.max(aqi, 0) / 20)] ?? 'extremely poor'
}

export interface AirDay {
	available: true
	date: string
	/** The worst hour of the day on the European air quality index. */
	europeanAqi: number | null
	band: string | null
	/** Fine dust, mean of the day in µg/m³. */
	pm25: number | null
	/** The highest UV index of the day. */
	uvIndex: number | null
	source: string
	retrievedAt: string
}

/** One day's air from its hours: the worst index, the mean of the fine dust, the highest UV. */
export function toAirDay({ hourly }: z.infer<typeof airSchema>, date: string): Omit<AirDay, 'available' | 'source' | 'retrievedAt'> | undefined {
	const [aqi, pm, uv] = [
		known(hourly.european_aqi),
		known(hourly.pm2_5),
		known(hourly.uv_index),
	]
	if (aqi.length === 0 && pm.length === 0 && uv.length === 0)
		return undefined
	const worst = aqi.length > 0
		? Math.max(...aqi)
		: null
	return {
		date,
		europeanAqi: worst,
		band: worst === null
			? null
			: airBand(worst),
		pm25: pm.length > 0
			? round1(mean(pm))
			: null,
		uvIndex: uv.length > 0
			? round1(Math.max(...uv))
			: null,
	}
}

/** The air at a place on a day: forecast a few days ahead, measured-and-modelled for the past. */
export async function airQuality({ lat, lon, date }: Point & { date: string }): Promise<AirDay | Unavailable> {
	const url = dayUrl('https://air-quality-api.open-meteo.com/v1/air-quality', { lat, lon }, date)
	url.searchParams.set('hourly', 'european_aqi,pm2_5,uv_index')
	const stored = await lookups.cached(PROVIDER, url.toString(), HOUR_MS, async () => {
		const answer = await ask(url, airSchema, 'air quality')
		return {
			day: answer && toAirDay(answer, date),
			asked: Boolean(answer),
			retrievedAt: new Date().toISOString(),
		}
	})
	if (!stored.day) {
		return {
			available: false,
			reason: stored.asked
				? 'No air quality data for this place on that day.'
				: 'Air quality is forecast only a few days ahead. That day is out of reach.',
		}
	}
	return {
		available: true,
		...stored.day,
		source: 'Open-Meteo air quality (CAMS)',
		retrievedAt: stored.retrievedAt,
	}
}

export const seaSchema = z.object({
	latitude: z.number(),
	longitude: z.number(),
	hourly: z.object({
		time: z.array(z.string()).min(1),
		sea_surface_temperature: values,
	}).refine(sameLength, 'The lists differ in length'),
	daily: z.object({
		time: z.array(z.string()).min(1),
		wave_height_max: values,
	}).refine(sameLength, 'The lists differ in length'),
})

export interface SeaDay {
	available: true
	date: string
	/** The highest waves of the day, in metres. */
	waveHeightM: number | null
	/** The water at the surface, mean of the day in °C. */
	seaTempC: number | null
	/** The piece of sea the numbers are for. It is open water near the place, not its beach. */
	at: Point
	source: string
	retrievedAt: string
}

/** One day's sea, or nothing when the model has no water there. */
export function toSeaDay(answer: z.infer<typeof seaSchema>, date: string): Omit<SeaDay, 'available' | 'source' | 'retrievedAt'> | undefined {
	const temps = known(answer.hourly.sea_surface_temperature)
	const wave = answer.daily.wave_height_max[answer.daily.time.indexOf(date)] ?? null
	if (temps.length === 0 && wave === null)
		return undefined
	return {
		date,
		waveHeightM: wave,
		seaTempC: temps.length > 0
			? round1(mean(temps))
			: null,
		at: { lat: answer.latitude, lon: answer.longitude },
	}
}

/** Waves and water temperature near a place on a day. Inland it throws `unsupported-region`. */
export async function seaConditions({ lat, lon, date }: Point & { date: string }): Promise<SeaDay | Unavailable> {
	const url = dayUrl('https://marine-api.open-meteo.com/v1/marine', { lat, lon }, date)
	url.searchParams.set('daily', 'wave_height_max')
	url.searchParams.set('hourly', 'sea_surface_temperature')
	const stored = await lookups.cached(PROVIDER, url.toString(), HOUR_MS, async () => {
		const answer = await ask(url, seaSchema, 'sea conditions')
		return {
			day: answer && toSeaDay(answer, date),
			asked: Boolean(answer),
			retrievedAt: new Date().toISOString(),
		}
	})
	if (!stored.asked)
		return { available: false, reason: 'The sea is forecast only about a week ahead. That day is out of reach.' }
	if (!stored.day)
		throw new LookupError('unsupported-region', PROVIDER, 'No sea near this place')
	return {
		available: true,
		...stored.day,
		source: 'Open-Meteo marine forecast',
		retrievedAt: stored.retrievedAt,
	}
}

export const elevationSchema = z.object({
	elevation: z.array(z.number()).length(1),
})

/** How high a place lies, in metres above sea level, from a 90 m terrain model. */
export async function elevation({ lat, lon }: Point): Promise<{ elevationM: number, source: string }> {
	const url = new URL('https://api.open-meteo.com/v1/elevation')
	url.searchParams.set('latitude', lat.toFixed(3))
	url.searchParams.set('longitude', lon.toFixed(3))
	const elevationM = await lookups.cached(PROVIDER, url.toString(), 30 * DAY_MS, async () => {
		const answer = await ask(url, elevationSchema, 'an elevation')
		if (!answer)
			throw new LookupError('upstream-invalid', PROVIDER, 'Open-Meteo gave an elevation that cannot be read')
		return Math.round(answer.elevation[0]!)
	})
	return { elevationM, source: 'Open-Meteo elevation (Copernicus terrain model)' }
}
