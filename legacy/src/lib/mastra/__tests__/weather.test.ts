import type { HistoricalWeatherResponse, SeasonalForecastResponse } from '../weather'
import { describe, expect, it } from 'vitest'
import { aggregateHistoricalData, analyzeSeasonalForecast } from '../weather'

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
					weather_code: [0, 61], // 0 = clear, 61 = rain
					sunshine_duration: [28800, 14400],
				},
				daily_units: {
					time: 'iso8601',
					temperature_2m_max: '°C',
					temperature_2m_min: '°C',
					temperature_2m_mean: '°C',
					precipitation_sum: 'mm',
					weather_code: 'wmo code',
					sunshine_duration: 's',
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

		it('should handle data spanning multiple years', () => {
			const mockData: HistoricalWeatherResponse = {
				latitude: 52.52,
				longitude: 13.41,
				elevation: 38,
				daily: {
					time: ['2020-05-01', '2021-05-01', '2022-05-01', '2023-05-01', '2024-05-01'],
					temperature_2m_max: [18, 19, 20, 21, 22],
					temperature_2m_min: [8, 9, 10, 11, 12],
					temperature_2m_mean: [13, 14, 15, 16, 17],
					precipitation_sum: [0, 2, 4, 6, 8],
					weather_code: [0, 0, 1, 61, 61],
					sunshine_duration: [28800, 28800, 25200, 14400, 14400],
				},
				daily_units: {
					time: 'iso8601',
					temperature_2m_max: '°C',
					temperature_2m_min: '°C',
					temperature_2m_mean: '°C',
					precipitation_sum: 'mm',
					weather_code: 'wmo code',
					sunshine_duration: 's',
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
