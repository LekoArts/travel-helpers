/**
 * Open-Meteo Weather API Integration
 *
 * This module provides functions to fetch and analyze weather data
 * for travel planning using the Open-Meteo API.
 */

import { z } from 'zod'
import { cachedJson } from './lookup'

const DAILY_FIELDS = [
	'temperature_2m_max',
	'temperature_2m_min',
	'temperature_2m_mean',
	'precipitation_sum',
	'weather_code',
	'sunshine_duration',
	'daylight_duration',
] as const

const historicalWeatherSchema = z.object({
	latitude: z.number(),
	longitude: z.number(),
	elevation: z.number(),
	daily: z.object({
		time: z.array(z.string()),
		temperature_2m_max: z.array(z.number()),
		temperature_2m_min: z.array(z.number()),
		temperature_2m_mean: z.array(z.number()),
		precipitation_sum: z.array(z.number()),
		weather_code: z.array(z.number()),
		sunshine_duration: z.array(z.number()),
		daylight_duration: z.array(z.number()),
	}),
	daily_units: z.object({
		time: z.string(),
		temperature_2m_max: z.string(),
		temperature_2m_min: z.string(),
		temperature_2m_mean: z.string(),
		precipitation_sum: z.string(),
		weather_code: z.string(),
		sunshine_duration: z.string(),
		daylight_duration: z.string(),
	}),
})

const forecastSeriesSchema = z.object({
	time: z.array(z.string()),
	temperature_2m_mean: z.array(z.number().nullable()),
	temperature_2m_anomaly: z.array(z.number().nullable()),
	precipitation_mean: z.array(z.number().nullable()),
	precipitation_anomaly: z.array(z.number().nullable()),
})

const forecastUnitsSchema = z.object({
	time: z.string(),
	temperature_2m_mean: z.string(),
	temperature_2m_anomaly: z.string(),
	precipitation_mean: z.string(),
	precipitation_anomaly: z.string(),
})

const seasonalForecastSchema = z.object({
	latitude: z.number(),
	longitude: z.number(),
	elevation: z.number(),
	weekly: forecastSeriesSchema.optional(),
	weekly_units: forecastUnitsSchema.optional(),
	monthly: forecastSeriesSchema.optional(),
	monthly_units: forecastUnitsSchema.optional(),
})
interface HistoricalWeatherParams {
	latitude: number
	longitude: number
	startDate: string // Format: YYYY-MM-DD
	endDate: string // Format: YYYY-MM-DD
}

interface SeasonalForecastParams {
	latitude: number
	longitude: number
	startDate: string // Format: YYYY-MM-DD
	endDate: string // Format: YYYY-MM-DD
}

interface DailyWeatherData {
	time: string[]
	temperature_2m_max: number[]
	temperature_2m_min: number[]
	temperature_2m_mean: number[]
	precipitation_sum: number[]
	weather_code: number[]
	sunshine_duration: number[]
	daylight_duration: number[]
}

export interface HistoricalWeatherResponse {
	latitude: number
	longitude: number
	elevation: number
	daily: DailyWeatherData
	daily_units: {
		time: string
		temperature_2m_max: string
		temperature_2m_min: string
		temperature_2m_mean: string
		precipitation_sum: string
		weather_code: string
		sunshine_duration: string
		daylight_duration: string
	}
}

interface WeeklyForecastData {
	time: string[]
	temperature_2m_mean: (number | null)[]
	temperature_2m_anomaly: (number | null)[]
	precipitation_mean: (number | null)[]
	precipitation_anomaly: (number | null)[]
}

interface MonthlyForecastData {
	time: string[]
	temperature_2m_mean: (number | null)[]
	temperature_2m_anomaly: (number | null)[]
	precipitation_mean: (number | null)[]
	precipitation_anomaly: (number | null)[]
}

export interface SeasonalForecastResponse {
	latitude: number
	longitude: number
	elevation: number
	weekly?: WeeklyForecastData
	weekly_units?: {
		time: string
		temperature_2m_mean: string
		temperature_2m_anomaly: string
		precipitation_mean: string
		precipitation_anomaly: string
	}
	monthly?: MonthlyForecastData
	monthly_units?: {
		time: string
		temperature_2m_mean: string
		temperature_2m_anomaly: string
		precipitation_mean: string
		precipitation_anomaly: string
	}
}

interface WeatherStatistics {
	avgHighTemp: number
	avgLowTemp: number
	avgMeanTemp: number
	avgPrecipitation: number
	sunnyDaysPercentage: number
	rainyDaysPercentage: number
	totalDays: number
}

interface WeatherForecastComparison {
	expectedTempAnomaly: number
	expectedPrecipitationAnomaly: number
	interpretation: {
		temperature: 'warmer' | 'colder' | 'normal'
		precipitation: 'wetter' | 'drier' | 'normal'
	}
	forecastType?: 'weekly' | 'monthly' | 'unavailable'
	reason?: string
}

export interface WeatherData {
	location: {
		latitude: number
		longitude: number
	}
	dateRange: {
		start: string
		end: string
	}
	historical: WeatherStatistics
	forecast?: WeatherForecastComparison
}

/** The same day of the month in another year; 29 February becomes the 28th in a year without it. */
function inYear(date: string, year: number): string {
	const monthDay = date.slice(5)
	const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0
	return `${year}-${monthDay === '02-29' && !leap
		? '02-28'
		: monthDay}`
}

/**
 * The trip's days in each of the last `yearsBack` years, one window a year
 * (a window over the new year runs into the next). Only those days are
 * fetched, all windows at once; a past year's weather does not change, so
 * each window is kept a month.
 */
export function pastWindows(startDate: string, endDate: string, yearsBack = 5, now = new Date()): { start: string, end: string }[] {
	const lastYear = now.getUTCFullYear() - 1
	const span = Number(endDate.slice(0, 4)) - Number(startDate.slice(0, 4))
	return Array.from({ length: yearsBack - span }, (_, i) => lastYear - span - i)
		.reverse()
		.map(year => ({
			start: inYear(startDate, year),
			end: inYear(endDate, year + span),
		}))
}

/**
 * Fetches the weather of the trip's days in past years from Open-Meteo's archive (5 years by default)
 */
export async function fetchHistoricalWeather(
	params: HistoricalWeatherParams,
	yearsBack = 5,
): Promise<HistoricalWeatherResponse> {
	const { latitude, longitude, startDate, endDate } = params
	const years = await Promise.all(pastWindows(startDate, endDate, yearsBack).map(async ({ start, end }) => {
		const url = new URL('https://archive-api.open-meteo.com/v1/archive')
		url.searchParams.set('latitude', latitude.toString())
		url.searchParams.set('longitude', longitude.toString())
		url.searchParams.set('start_date', start)
		url.searchParams.set('end_date', end)
		url.searchParams.set('daily', DAILY_FIELDS.join(','))
		url.searchParams.set('timezone', 'auto')
		const { data } = await cachedJson({
			provider: 'open-meteo',
			key: `v3:archive:${latitude},${longitude}:${start}:${end}`,
			maxAgeMs: 30 * 86400000,
			url,
			schema: historicalWeatherSchema,
		})
		return data as HistoricalWeatherResponse
	}))
	const [first] = years
	if (!first)
		throw new Error('No past year to compare these dates with.')
	const daily = Object.fromEntries(['time', ...DAILY_FIELDS].map(field => [
		field,
		years.flatMap(year => year.daily[field as keyof DailyWeatherData] as (string | number)[]),
	])) as unknown as DailyWeatherData
	return { ...first, daily }
}

/** Whole days from today until the trip starts; negative once it has started. */
function daysUntil(startDate: string): number {
	const today = new Date()
	today.setHours(0, 0, 0, 0)
	const start = new Date(startDate)
	start.setHours(0, 0, 0, 0)
	return Math.floor((start.getTime() - today.getTime()) / (1000 * 60 * 60 * 24))
}

/**
 * Determines the forecast type based on how far in the future the dates are
 * - Today to 46 days ahead: use weekly forecast (EC46)
 * - 47 days to 7 months ahead: use monthly forecast (SEAS5)
 * - Beyond 7 months or in the past: unavailable
 */
function getForecastType(startDate: string): 'weekly' | 'monthly' | 'unavailable' {
	const days = daysUntil(startDate)

	if (days < 0) {
		// Date is in the past
		return 'unavailable'
	}
	else if (days <= 46) {
		// Today to 46 days - use EC46 weekly forecast
		return 'weekly'
	}
	else if (days <= 210) {
		// 47 days to 7 months (~210 days) - use SEAS5 monthly forecast
		return 'monthly'
	}
	else {
		// Beyond 7 months
		return 'unavailable'
	}
}

/**
 * Fetches seasonal forecast data from Open-Meteo API
 * Uses weekly data for next 46 days, monthly data for up to 7 months
 */
export async function fetchSeasonalForecast(
	params: SeasonalForecastParams,
): Promise<SeasonalForecastResponse | null> {
	const { latitude, longitude, startDate, endDate } = params

	const forecastType = getForecastType(startDate)

	if (forecastType === 'unavailable') {
		return null
	}

	const url = new URL('https://seasonal-api.open-meteo.com/v1/seasonal')
	url.searchParams.set('latitude', latitude.toString())
	url.searchParams.set('longitude', longitude.toString())
	url.searchParams.set('start_date', startDate)
	url.searchParams.set('end_date', endDate)

	if (forecastType === 'weekly') {
		url.searchParams.set('weekly', [
			'temperature_2m_mean',
			'temperature_2m_anomaly',
			'precipitation_mean',
			'precipitation_anomaly',
		].join(','))
	}
	else {
		url.searchParams.set('monthly', [
			'temperature_2m_mean',
			'temperature_2m_anomaly',
			'precipitation_mean',
			'precipitation_anomaly',
		].join(','))
	}

	url.searchParams.set('timezone', 'auto')

	const { data } = await cachedJson({
		provider: 'open-meteo',
		key: `v2:seasonal:${latitude},${longitude}:${startDate}:${endDate}:${forecastType}`,
		maxAgeMs: 21600000,
		url,
		schema: seasonalForecastSchema,
	})
	return data as SeasonalForecastResponse
}

/**
 * A day counts as sunny when the sun shone for at least half of its daylight.
 * The archive's weather code cannot say so: it is "overcast" or wetter on
 * almost every day, however much sun there was.
 */
function isSunnyDay(sunshineSeconds: number, daylightSeconds: number): boolean {
	return daylightSeconds > 0 && sunshineSeconds / daylightSeconds >= 0.5
}

function isRainyWeather(weatherCode: number): boolean {
	// 51-67 = Rain, drizzle, 80-82 = Rain showers, 95-99 = Thunderstorms
	return (weatherCode >= 51 && weatherCode <= 67)
		|| (weatherCode >= 80 && weatherCode <= 82)
		|| (weatherCode >= 95 && weatherCode <= 99)
}

/**
 * Aggregates historical weather data into statistics
 */
export function aggregateHistoricalData(
	historicalData: HistoricalWeatherResponse,
): WeatherStatistics {
	let totalHighTemp = 0
	let totalLowTemp = 0
	let totalMeanTemp = 0
	let totalPrecipitation = 0
	let sunnyDays = 0
	let rainyDays = 0
	let totalDays = 0

	const { daily } = historicalData
	const days = daily.time.length
	if (days === 0)
		throw new Error('No historical weather was found for these dates')

	for (let i = 0; i < days; i++) {
		totalHighTemp += daily.temperature_2m_max[i]
		totalLowTemp += daily.temperature_2m_min[i]
		totalMeanTemp += daily.temperature_2m_mean[i]
		totalPrecipitation += daily.precipitation_sum[i]

		if (isSunnyDay(daily.sunshine_duration[i], daily.daylight_duration[i])) {
			sunnyDays++
		}

		if (isRainyWeather(daily.weather_code[i])) {
			rainyDays++
		}

		totalDays++
	}

	return {
		avgHighTemp: Math.round((totalHighTemp / totalDays) * 10) / 10,
		avgLowTemp: Math.round((totalLowTemp / totalDays) * 10) / 10,
		avgMeanTemp: Math.round((totalMeanTemp / totalDays) * 10) / 10,
		avgPrecipitation: Math.round((totalPrecipitation / totalDays) * 10) / 10,
		sunnyDaysPercentage: Math.round((sunnyDays / totalDays) * 100),
		rainyDaysPercentage: Math.round((rainyDays / totalDays) * 100),
		totalDays,
	}
}

/**
 * Analyzes seasonal forecast anomalies from weekly or monthly data
 */
export function analyzeSeasonalForecast(
	forecastData: SeasonalForecastResponse,
	forecastType: 'weekly' | 'monthly',
): WeatherForecastComparison {
	const data = forecastType === 'weekly'
		? forecastData.weekly
		: forecastData.monthly

	if (!data) {
		throw new Error(`No ${forecastType} data available in forecast response`)
	}

	// Filter out null values and average the anomalies
	const tempAnomalies = data.temperature_2m_anomaly.filter((v): v is number => v !== null)
	const precipAnomalies = data.precipitation_anomaly.filter((v): v is number => v !== null)

	if (tempAnomalies.length === 0 || precipAnomalies.length === 0) {
		throw new Error('Forecast data contains only null values')
	}

	const avgTempAnomaly = tempAnomalies.reduce((sum, val) => sum + val, 0) / tempAnomalies.length
	const avgPrecipAnomaly = precipAnomalies.reduce((sum, val) => sum + val, 0) / precipAnomalies.length

	// Interpret anomalies (thresholds: >1°C significant, >5mm significant)
	let tempInterpretation: 'warmer' | 'colder' | 'normal'
	if (avgTempAnomaly > 1) {
		tempInterpretation = 'warmer'
	}
	else if (avgTempAnomaly < -1) {
		tempInterpretation = 'colder'
	}
	else {
		tempInterpretation = 'normal'
	}

	let precipInterpretation: 'wetter' | 'drier' | 'normal'
	if (avgPrecipAnomaly > 5) {
		precipInterpretation = 'wetter'
	}
	else if (avgPrecipAnomaly < -5) {
		precipInterpretation = 'drier'
	}
	else {
		precipInterpretation = 'normal'
	}

	return {
		expectedTempAnomaly: Math.round(avgTempAnomaly * 10) / 10,
		expectedPrecipitationAnomaly: Math.round(avgPrecipAnomaly * 10) / 10,
		interpretation: {
			temperature: tempInterpretation,
			precipitation: precipInterpretation,
		},
		forecastType,
	}
}

/**
 * Keeps only the days that fall inside the travel window, whatever their year.
 *
 * The archive request covers one continuous stretch of several years, so without
 * this an April trip would be averaged over every season.
 */
export function keepTravelWindow(
	historicalData: HistoricalWeatherResponse,
	startDate: string,
	endDate: string,
): HistoricalWeatherResponse {
	const from = startDate.slice(5)
	const to = endDate.slice(5)
	// A window such as 28 December to 3 January wraps around the end of the year.
	const inWindow = (day: string): boolean => from <= to
		? day >= from && day <= to
		: day >= from || day <= to

	const { daily } = historicalData
	const keep = daily.time.map(date => inWindow(date.slice(5)))
	const pick = <T>(values: T[]): T[] => values.filter((_, i) => keep[i])

	return {
		...historicalData,
		daily: {
			...daily,
			time: pick(daily.time),
			temperature_2m_max: pick(daily.temperature_2m_max),
			temperature_2m_min: pick(daily.temperature_2m_min),
			temperature_2m_mean: pick(daily.temperature_2m_mean),
			precipitation_sum: pick(daily.precipitation_sum),
			weather_code: pick(daily.weather_code),
			sunshine_duration: pick(daily.sunshine_duration),
			daylight_duration: pick(daily.daylight_duration),
		},
	}
}

/**
 * Main function to get comprehensive weather insights for a trip
 */
export async function getWeatherData(
	latitude: number,
	longitude: number,
	startDate: string,
	endDate: string,
): Promise<WeatherData> {
	if (!(Date.parse(`${startDate}T00:00:00Z`) <= Date.parse(`${endDate}T00:00:00Z`)))
		throw new Error('The end date must not be before the start date.')
	const forecastType = getForecastType(startDate)
	const [historicalData, forecastData] = await Promise.all([
		fetchHistoricalWeather({
			latitude,
			longitude,
			startDate,
			endDate,
		}),
		forecastType === 'unavailable'
			? undefined
			// The seasonal outlook is optional; typical weather still answers without it.
			: fetchSeasonalForecast({
					latitude,
					longitude,
					startDate,
					endDate,
				}).catch(() => undefined),
	])

	const historicalStats = aggregateHistoricalData(keepTravelWindow(historicalData, startDate, endDate))

	let forecastComparison: WeatherForecastComparison | undefined
	if (forecastType === 'unavailable') {
		forecastComparison = {
			expectedTempAnomaly: 0,
			expectedPrecipitationAnomaly: 0,
			interpretation: {
				temperature: 'normal',
				precipitation: 'normal',
			},
			forecastType: 'unavailable',
			reason: daysUntil(startDate) < 0
				? 'Forecast not available for past dates'
				: 'Forecast only available up to 7 months in advance',
		}
	}
	else if (forecastData) {
		try {
			forecastComparison = analyzeSeasonalForecast(forecastData, forecastType)
		}
		catch {
			// An outlook that cannot be read is left out, as one that did not come.
		}
	}

	return {
		location: { latitude, longitude },
		dateRange: { start: startDate, end: endDate },
		historical: historicalStats,
		forecast: forecastComparison,
	}
}
