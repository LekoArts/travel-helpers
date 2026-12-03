import type { Point } from './places'
import { HOUR_MS, lookups } from '../cache'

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
	sunrise: string
	sunset: string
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

interface OpenMeteoDaily {
	time: string[]
	weather_code: number[]
	temperature_2m_max: number[]
	temperature_2m_min: number[]
	precipitation_sum: number[]
	precipitation_probability_max: (number | null)[]
	wind_speed_10m_max: number[]
	uv_index_max: (number | null)[]
	sunrise: string[]
	sunset: string[]
}

/** The days of a forecast that fall inside the asked dates. */
export function toForecastDays(daily: OpenMeteoDaily, startDate: string, endDate: string): ForecastDay[] {
	return daily.time.flatMap((date, i) => date < startDate || date > endDate
		? []
		: [
				{
					date,
					conditions: conditionsOf(daily.weather_code[i]),
					highC: daily.temperature_2m_max[i],
					lowC: daily.temperature_2m_min[i],
					rainMm: daily.precipitation_sum[i],
					rainChance: daily.precipitation_probability_max[i] ?? null,
					windKmh: daily.wind_speed_10m_max[i],
					uvIndex: daily.uv_index_max[i] ?? null,
					sunrise: daily.sunrise[i].slice(11),
					sunset: daily.sunset[i].slice(11),
				},
			])
}

function datesBetween(startDate: string, endDate: string): string[] {
	const dates: string[] = []
	for (let day = Date.parse(`${startDate}T00:00:00Z`); day <= Date.parse(`${endDate}T00:00:00Z`) && dates.length < 60; day += 24 * HOUR_MS)
		dates.push(new Date(day).toISOString().slice(0, 10))
	return dates
}

/** Whether every day of an answer can be read. One that cannot must not replace a stored answer. */
function usable(daily: OpenMeteoDaily): boolean {
	try {
		const days = toForecastDays(daily, '0000-01-01', '9999-12-31')
		return days.length > 0 && days.every(day => Number.isFinite(day.highC) && Number.isFinite(day.lowC) && typeof day.sunrise === 'string' && typeof day.sunset === 'string')
	}
	catch {
		return false
	}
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
			throw new Error(`Open-Meteo request failed (${res.status})`)
		const body = await res.json() as { daily?: OpenMeteoDaily }
		// Checked before it replaces a stored answer.
		if (!body.daily || !usable(body.daily))
			throw new Error('Open-Meteo gave no usable forecast')
		return {
			daily: body.daily,
			retrievedAt: new Date().toISOString(),
		}
	})
	const days = toForecastDays(daily, startDate, endDate)
	if (days.length === 0) {
		return {
			available: false,
			reason: startDate > (daily.time.at(-1) ?? '')
				? tooFar
				: 'These dates are in the past.',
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
