import type { HistoricalWeatherResponse, SeasonalForecastResponse } from '../weather'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { aggregateHistoricalData, analyzeSeasonalForecast, fetchHistoricalWeather, keepTravelWindow, pastWindows } from '../weather'

vi.mock('../../db', async () => {
	const { createClient } = await import('@libsql/client')
	return {
		database: createClient({ url: ':memory:' }),
	}
})

afterEach(() => {
	vi.unstubAllGlobals()
})

describe('pastWindows', () => {
	const now = new Date('2026-12-07T12:00:00Z')

	it('asks for the trip\'s days in each of the last five years, and nothing between', () => {
		expect(pastWindows('2027-04-10', '2027-04-13', 5, now)).toEqual([
			{ start: '2021-04-10', end: '2021-04-13' },
			{ start: '2022-04-10', end: '2022-04-13' },
			{ start: '2023-04-10', end: '2023-04-13' },
			{ start: '2024-04-10', end: '2024-04-13' },
			{ start: '2025-04-10', end: '2025-04-13' },
		])
	})

	it('runs a window over the new year into the next, and ends it in the past', () => {
		expect(pastWindows('2026-12-28', '2027-01-03', 5, now)).toEqual([
			{ start: '2021-12-28', end: '2022-01-03' },
			{ start: '2022-12-28', end: '2023-01-03' },
			{ start: '2023-12-28', end: '2024-01-03' },
			{ start: '2024-12-28', end: '2025-01-03' },
		])
	})

	it('takes 28 February for 29 February in a year without it', () => {
		expect(pastWindows('2028-02-29', '2028-03-01', 2, now)).toEqual([
			{ start: '2024-02-29', end: '2024-03-01' },
			{ start: '2025-02-28', end: '2025-03-01' },
		])
	})
})

describe('fetchHistoricalWeather', () => {
	it('fetches each year\'s window at once and puts them together in order', async () => {
		const asked: string[] = []
		vi.stubGlobal('fetch', vi.fn(async (url: URL | string) => {
			const start = new URL(String(url)).searchParams.get('start_date')!
			asked.push(start)
			await new Promise(resolve => setTimeout(resolve, start.startsWith('2023')
				? 10
				: 0))
			return new Response(JSON.stringify({
				latitude: 1,
				longitude: 2,
				elevation: 3,
				daily: {
					time: [start],
					temperature_2m_max: [20],
					temperature_2m_min: [10],
					temperature_2m_mean: [15],
					precipitation_sum: [0],
					weather_code: [0],
					sunshine_duration: [1],
					daylight_duration: [2],
				},
				daily_units: {
					time: 'iso8601',
					temperature_2m_max: '°C',
					temperature_2m_min: '°C',
					temperature_2m_mean: '°C',
					precipitation_sum: 'mm',
					weather_code: 'wmo code',
					sunshine_duration: 's',
					daylight_duration: 's',
				},
			}))
		}))

		const answer = await fetchHistoricalWeather({
			latitude: 1,
			longitude: 2,
			startDate: '2027-04-10',
			endDate: '2027-04-13',
		}, 3)

		expect(asked).toHaveLength(3)
		expect(answer.daily.time).toEqual(['2023-04-10', '2024-04-10', '2025-04-10'])
		expect(answer.daily.temperature_2m_max).toEqual([20, 20, 20])
	})
})

describe('weather utilities', () => {
	describe('aggregateHistoricalData', () => {
		it('should aggregate historical weather data correctly', () => {
			const mockData: HistoricalWeatherResponse = {
				latitude: 52.52,
				longitude: 13.41,
				elevation: 38,
				daily: {
					time: ['2023-05-01', '2023-05-02'],
					temperature_2m_max: [20, 22],
					temperature_2m_min: [10, 12],
					temperature_2m_mean: [15, 17],
					precipitation_sum: [0, 5],
					weather_code: [3, 61], // the archive calls even a sunny day overcast
					sunshine_duration: [28800, 14400],
					daylight_duration: [43200, 43200],
				},
				daily_units: {
					time: 'iso8601',
					temperature_2m_max: '°C',
					temperature_2m_min: '°C',
					temperature_2m_mean: '°C',
					precipitation_sum: 'mm',
					weather_code: 'wmo code',
					sunshine_duration: 's',
					daylight_duration: 's',
				},
			}

			const result = aggregateHistoricalData(mockData)

			expect(result.avgHighTemp).toBe(21) // (20 + 22) / 2
			expect(result.avgLowTemp).toBe(11) // (10 + 12) / 2
			expect(result.avgMeanTemp).toBe(16) // (15 + 17) / 2
			expect(result.avgPrecipitation).toBe(2.5) // (0 + 5) / 2
			expect(result.sunnyDaysPercentage).toBe(50) // 1 sunny out of 2 days
			expect(result.rainyDaysPercentage).toBe(50) // 1 rainy out of 2 days
			expect(result.totalDays).toBe(2)
		})

		it('should refuse to average when the window held no days', () => {
			const empty: HistoricalWeatherResponse = {
				latitude: 0,
				longitude: 0,
				elevation: 0,
				daily: {
					time: [],
					temperature_2m_max: [],
					temperature_2m_min: [],
					temperature_2m_mean: [],
					precipitation_sum: [],
					weather_code: [],
					sunshine_duration: [],
					daylight_duration: [],
				},
				daily_units: {
					time: 'iso8601',
					temperature_2m_max: '°C',
					temperature_2m_min: '°C',
					temperature_2m_mean: '°C',
					precipitation_sum: 'mm',
					weather_code: 'wmo code',
					sunshine_duration: 's',
					daylight_duration: 's',
				},
			}

			expect(() => aggregateHistoricalData(empty)).toThrow('No historical weather was found for these dates')
		})

		it('should handle data spanning multiple years', () => {
			const mockData: HistoricalWeatherResponse = {
				latitude: 52.52,
				longitude: 13.41,
				elevation: 38,
				daily: {
					time: [
						'2020-05-01',
						'2021-05-01',
						'2022-05-01',
						'2023-05-01',
						'2024-05-01',
					],
					temperature_2m_max: [18, 19, 20, 21, 22],
					temperature_2m_min: [8, 9, 10, 11, 12],
					temperature_2m_mean: [13, 14, 15, 16, 17],
					precipitation_sum: [0, 2, 4, 6, 8],
					weather_code: [3, 3, 3, 61, 61],
					sunshine_duration: [28800, 28800, 25200, 14400, 14400],
					daylight_duration: [43200, 43200, 43200, 43200, 43200],
				},
				daily_units: {
					time: 'iso8601',
					temperature_2m_max: '°C',
					temperature_2m_min: '°C',
					temperature_2m_mean: '°C',
					precipitation_sum: 'mm',
					weather_code: 'wmo code',
					sunshine_duration: 's',
					daylight_duration: 's',
				},
			}

			const result = aggregateHistoricalData(mockData)

			expect(result.totalDays).toBe(5)
			expect(result.avgHighTemp).toBe(20) // (18+19+20+21+22)/5
			expect(result.avgLowTemp).toBe(10) // (8+9+10+11+12)/5
			expect(result.sunnyDaysPercentage).toBe(60) // 3 sunny out of 5 days
			expect(result.rainyDaysPercentage).toBe(40) // 2 rainy out of 5 days
		})
	})

	describe('keepTravelWindow', () => {
		function history(dates: string[]): HistoricalWeatherResponse {
			const values = dates.map((_, i) => i)
			return {
				latitude: 0,
				longitude: 0,
				elevation: 0,
				daily: {
					time: dates,
					temperature_2m_max: values,
					temperature_2m_min: values,
					temperature_2m_mean: values,
					precipitation_sum: values,
					weather_code: values,
					sunshine_duration: values,
					daylight_duration: values,
				},
				daily_units: {
					time: 'iso8601',
					temperature_2m_max: '°C',
					temperature_2m_min: '°C',
					temperature_2m_mean: '°C',
					precipitation_sum: 'mm',
					weather_code: 'wmo code',
					sunshine_duration: 's',
					daylight_duration: 's',
				},
			}
		}

		it('should drop the days between one year\'s window and the next', () => {
			const data = history([
				'2024-04-01',
				'2024-04-08',
				'2024-04-09',
				'2024-11-15',
				'2025-03-31',
				'2025-04-01',
				'2025-04-08',
			])

			const result = keepTravelWindow(data, '2027-04-01', '2027-04-08')

			expect(result.daily.time).toEqual([
				'2024-04-01',
				'2024-04-08',
				'2025-04-01',
				'2025-04-08',
			])
			expect(result.daily.temperature_2m_max).toEqual([0, 1, 5, 6])
			expect(result.daily.sunshine_duration).toEqual([0, 1, 5, 6])
			expect(result.daily.daylight_duration).toEqual([0, 1, 5, 6])
		})

		it('should keep both sides of a window that crosses the new year', () => {
			const data = history([
				'2023-12-27',
				'2023-12-28',
				'2024-01-03',
				'2024-01-04',
				'2024-07-01',
				'2024-12-31',
			])

			const result = keepTravelWindow(data, '2026-12-28', '2027-01-03')

			expect(result.daily.time).toEqual(['2023-12-28', '2024-01-03', '2024-12-31'])
		})
	})

	describe('analyzeSeasonalForecast', () => {
		it('should interpret warmer than normal weekly forecast', () => {
			const mockForecast: SeasonalForecastResponse = {
				latitude: 52.52,
				longitude: 13.41,
				elevation: 38,
				weekly: {
					time: ['2025-05-01'],
					temperature_2m_mean: [18],
					temperature_2m_anomaly: [2.5], // Significantly warmer
					precipitation_mean: [10],
					precipitation_anomaly: [0], // Normal
				},
				weekly_units: {
					time: 'iso8601',
					temperature_2m_mean: '°C',
					temperature_2m_anomaly: '°C',
					precipitation_mean: 'mm',
					precipitation_anomaly: 'mm',
				},
			}

			const result = analyzeSeasonalForecast(mockForecast, 'weekly')

			expect(result.expectedTempAnomaly).toBe(2.5)
			expect(result.interpretation.temperature).toBe('warmer')
			expect(result.interpretation.precipitation).toBe('normal')
			expect(result.forecastType).toBe('weekly')
		})

		it('should interpret colder than normal monthly forecast', () => {
			const mockForecast: SeasonalForecastResponse = {
				latitude: 52.52,
				longitude: 13.41,
				elevation: 38,
				monthly: {
					time: ['2025-05-01'],
					temperature_2m_mean: [12],
					temperature_2m_anomaly: [-2.5], // Significantly colder
					precipitation_mean: [20],
					precipitation_anomaly: [10], // Wetter
				},
				monthly_units: {
					time: 'iso8601',
					temperature_2m_mean: '°C',
					temperature_2m_anomaly: '°C',
					precipitation_mean: 'mm',
					precipitation_anomaly: 'mm',
				},
			}

			const result = analyzeSeasonalForecast(mockForecast, 'monthly')

			expect(result.expectedTempAnomaly).toBe(-2.5)
			expect(result.interpretation.temperature).toBe('colder')
			expect(result.interpretation.precipitation).toBe('wetter')
			expect(result.forecastType).toBe('monthly')
		})

		it('should filter out null values from forecast data', () => {
			const mockForecast: SeasonalForecastResponse = {
				latitude: 52.52,
				longitude: 13.41,
				elevation: 38,
				weekly: {
					time: ['2025-05-01', '2025-05-08'],
					temperature_2m_mean: [15, 16],
					temperature_2m_anomaly: [null, 0.5], // One null value
					precipitation_mean: [2, 3],
					precipitation_anomaly: [-8, null], // One null value
				},
				weekly_units: {
					time: 'iso8601',
					temperature_2m_mean: '°C',
					temperature_2m_anomaly: '°C',
					precipitation_mean: 'mm',
					precipitation_anomaly: 'mm',
				},
			}

			const result = analyzeSeasonalForecast(mockForecast, 'weekly')

			expect(result.interpretation.temperature).toBe('normal') // Based on 0.5
			expect(result.interpretation.precipitation).toBe('drier') // Based on -8
		})
	})
})
