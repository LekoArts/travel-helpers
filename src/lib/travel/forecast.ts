import type { Point } from './places'
import type { DayFlag } from './suitability'
import { z } from 'zod'
import { HOUR_MS, httpFailure, LookupError, lookups } from '../cache'
import { judgeDay } from './suitability'

/** One day of the weather forecast, in the place's own time. */
export interface ForecastDay {
	date: string
	conditions: string
	highC: number
	lowC: number
	rainMm: number
	/** Chance of any rain or snow that day, in percent. */
	rainChance: number | null
	windKmh: number
	uvIndex: number | null
	/** Nothing for a day on which the sun does not rise or does not set. */
	sunrise: string | null
	sunset: string | null
	/** What the day's numbers warn of, decided by the limits in `suitability.ts`. Empty for a day with nothing to warn of. */
	flags: DayFlag[]
}

export type Forecast
	= | { available: true, days: ForecastDay[], missingDates: string[], source: string, retrievedAt: string }
		| { available: false, reason: string }

/** How far ahead Open-Meteo forecasts. */
export const FORECAST_DAYS = 16
const SOURCE = 'Open-Meteo forecast'

const CONDITIONS: [codes: number[], words: string][] = [
	[
		[0],
		'clear',
	],
	[
		[1, 2],
		'partly cloudy',
	],
	[
		[3],
		'overcast',
	],
	[
		[45, 48],
		'fog',
	],
	[
		[51, 53, 55, 56, 57],
		'drizzle',
	],
	[
		[61, 63, 80, 81],
		'rain',
	],
	[
		[65, 82],
		'heavy rain',
	],
	[
		[66, 67],
		'freezing rain',
	],
	[
		[71, 73, 75, 77, 85, 86],
		'snow',
	],
	[
		[95, 96, 99],
		'thunderstorm',
	],
]

/** A WMO weather code in words. */
export function conditionsOf(code: number): string {
	return CONDITIONS.find(([codes]) => codes.includes(code))?.[1] ?? 'unknown'
}

const numbers = z.array(z.number().nullable())
/** Checked before an answer is stored: every list is there and as long as the list of days. */
export const dailySchema = z.object({
	time: z.array(z.string()).min(1),
	weather_code: numbers,
	temperature_2m_max: numbers,
	temperature_2m_min: numbers,
	precipitation_sum: numbers,
	precipitation_probability_max: numbers,
	wind_speed_10m_max: numbers,
	uv_index_max: numbers,
	sunrise: z.array(z.string().nullable()),
	sunset: z.array(z.string().nullable()),
}).refine(daily => Object.values(daily).every(list => list.length === daily.time.length), 'The lists differ in length')
type OpenMeteoDaily = z.infer<typeof dailySchema>

/** The days of a forecast that fall inside the asked dates. A day the forecast has gaps for is left out. */
export function toForecastDays(daily: OpenMeteoDaily, startDate: string, endDate: string): ForecastDay[] {
	return daily.time.flatMap((date, i) => {
		const [code, highC, lowC, rainMm, windKmh, sunrise, sunset] = [
			daily.weather_code[i],
			daily.temperature_2m_max[i],
			daily.temperature_2m_min[i],
			daily.precipitation_sum[i],
			daily.wind_speed_10m_max[i],
			daily.sunrise[i],
			daily.sunset[i],
		]
		if (date < startDate || date > endDate || code === null || highC === null || lowC === null || rainMm === null || windKmh === null)
			return []
		const weather = {
			conditions: conditionsOf(code),
			highC,
			lowC,
			rainMm,
			rainChance: daily.precipitation_probability_max[i] ?? null,
			windKmh,
			uvIndex: daily.uv_index_max[i] ?? null,
		}
		return [
			{
				date,
				...weather,
				// Polar night and midnight sun come back as the same instant twice.
				sunrise: sunrise && sunrise !== sunset
					? sunrise.slice(11)
					: null,
				sunset: sunset && sunrise !== sunset
					? sunset.slice(11)
					: null,
				flags: judgeDay(weather),
			},
		]
	})
}

function datesBetween(startDate: string, endDate: string): string[] {
	const dates: string[] = []
	for (let day = Date.parse(`${startDate}T00:00:00Z`); day <= Date.parse(`${endDate}T00:00:00Z`) && dates.length < 60; day += 24 * HOUR_MS)
		dates.push(new Date(day).toISOString().slice(0, 10))
	return dates
}

/** Why a forecast holds no day of a stay: its days have gaps, the stay lies beyond it, or before it. */
export function whyNoDays(forecastDates: string[], startDate: string, endDate: string): 'gap' | 'far' | 'past' {
	if (forecastDates.some(date => date >= startDate && date <= endDate))
		return 'gap'
	return startDate > (forecastDates.at(-1) ?? '')
		? 'far'
		: 'past'
}

/**
 * The weather forecast for the asked days. A forecast only reaches
 * {@link FORECAST_DAYS} days ahead: for dates past that it says so, and
 * typical weather from past years is the thing to use instead.
 */
export async function getForecast(point: Point, startDate: string, endDate: string, now = Date.now()): Promise<Forecast> {
	// The place's own date can be a day ahead of or behind UTC. Dates clearly out
	// of reach are refused without a request; the rest is decided by the days that come back.
	const yesterday = new Date(now - 24 * HOUR_MS).toISOString().slice(0, 10)
	const horizon = new Date(now + FORECAST_DAYS * 24 * HOUR_MS).toISOString().slice(0, 10)
	const tooFar = `A forecast only reaches ${FORECAST_DAYS} days ahead. Use typical weather from past years for these dates and say that it is not a forecast.`
	if (endDate < startDate)
		return { available: false, reason: 'The end date is before the start date.' }
	if (startDate > horizon)
		return { available: false, reason: tooFar }
	if (endDate < yesterday)
		return { available: false, reason: 'These dates are in the past.' }

	const url = new URL('https://api.open-meteo.com/v1/forecast')
	url.searchParams.set('latitude', point.lat.toFixed(2))
	url.searchParams.set('longitude', point.lon.toFixed(2))
	url.searchParams.set('daily', 'weather_code,temperature_2m_max,temperature_2m_min,precipitation_sum,precipitation_probability_max,wind_speed_10m_max,uv_index_max,sunrise,sunset')
	url.searchParams.set('timezone', 'auto')
	url.searchParams.set('forecast_days', String(FORECAST_DAYS))
	const { daily, retrievedAt } = await lookups.cached('open-meteo', url.toString(), 3 * HOUR_MS, async () => {
		const res = await fetch(url, {
			signal: AbortSignal.timeout(15_000),
		})
		if (!res.ok)
			throw httpFailure('open-meteo', res.status, `Open-Meteo request failed (${res.status})`)
		// Checked before it replaces a stored answer.
		const daily = dailySchema.safeParse((await res.json() as { daily?: unknown }).daily)
		if (!daily.success)
			throw new LookupError('upstream-invalid', 'open-meteo', 'Open-Meteo gave no usable forecast')
		return {
			daily: daily.data,
			retrievedAt: new Date().toISOString(),
		}
	})
	const days = toForecastDays(daily, startDate, endDate)
	if (days.length === 0) {
		return {
			available: false,
			reason: {
				gap: 'The forecast has no data for these dates right now.',
				far: tooFar,
				past: 'These dates are in the past.',
			}[whyNoDays(daily.time, startDate, endDate)],
		}
	}
	return {
		available: true,
		days,
		missingDates: datesBetween(startDate, endDate).filter(date => !days.some(day => day.date === date)),
		source: SOURCE,
		retrievedAt,
	}
}
