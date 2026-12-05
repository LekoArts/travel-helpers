import type { DayWeather } from '../suitability'
import { describe, expect, it } from 'vitest'
import { dailySchema, toForecastDays } from '../forecast'
import { judgeAir, judgeDay, LIMITS } from '../suitability'

const mild: DayWeather = {
	conditions: 'partly cloudy',
	highC: 18,
	lowC: 9,
	rainMm: 0,
	rainChance: 10,
	windKmh: 12,
	uvIndex: 4,
}
function names(day: Partial<DayWeather>, air?: Parameters<typeof judgeDay>[1]) {
	return judgeDay({
		...mild,
		...day,
	}, air).map(flag => flag.flag)
}

describe('judgeDay', () => {
	it('flags nothing on a mild day', () => {
		expect(judgeDay(mild)).toEqual([])
	})

	it('keeps its limits in one table', () => {
		expect(LIMITS).toEqual({
			rainMm: 5,
			rainChance: 70,
			rainChanceMm: 1,
			stormKmh: 62,
			windKmh: 39,
			heatC: 32,
			coldC: 0,
			poorAir: 60,
			highUv: 8,
		})
	})

	it('flags rain from 5 mm, with the millimetres behind it', () => {
		expect(names({ rainMm: 4.9 })).toEqual([])
		expect(judgeDay({ ...mild, rainMm: 5 })).toEqual([
			{
				flag: 'rain',
				value: 5,
				unit: 'mm',
				limit: 5,
			},
		])
		expect(judgeDay({ ...mild, rainMm: 23.4 })).toEqual([
			{
				flag: 'rain',
				value: 23.4,
				unit: 'mm',
				limit: 5,
			},
		])
	})

	it('flags likely rain from 70 percent when at least 1 mm is expected, with the percent behind it', () => {
		expect(names({ rainMm: 2, rainChance: 69 })).toEqual([])
		expect(judgeDay({ ...mild, rainMm: 2, rainChance: 70 })).toEqual([
			{
				flag: 'rain',
				value: 70,
				unit: '%',
				limit: 70,
			},
		])
		expect(names({ rainMm: 0.9, rainChance: 95 })).toEqual([])
		expect(names({ rainMm: 1, rainChance: 95 })).toEqual(['rain'])
	})

	it('does not flag rain on an unknown chance, and still does on the millimetres', () => {
		expect(names({ rainMm: 2, rainChance: null })).toEqual([])
		expect(names({ rainMm: 6, rainChance: null })).toEqual(['rain'])
	})

	it('flags wind from 39 km/h and a storm from 62, never both', () => {
		expect(names({ windKmh: 38.9 })).toEqual([])
		expect(judgeDay({ ...mild, windKmh: 39 })).toEqual([
			{
				flag: 'wind',
				value: 39,
				unit: 'km/h',
				limit: 39,
			},
		])
		expect(names({ windKmh: 61.9 })).toEqual(['wind'])
		expect(judgeDay({ ...mild, windKmh: 62 })).toEqual([
			{
				flag: 'storm',
				value: 62,
				unit: 'km/h',
				limit: 62,
			},
		])
	})

	it('flags a thunderstorm as a storm whatever the wind, and says why', () => {
		expect(judgeDay({ ...mild, conditions: 'thunderstorm', windKmh: 15 })).toEqual([
			{
				flag: 'storm',
				value: 15,
				unit: 'km/h',
				limit: 62,
				because: 'thunderstorm',
			},
		])
		expect(judgeDay({ ...mild, conditions: 'thunderstorm', windKmh: 70 })).toEqual([
			{
				flag: 'storm',
				value: 70,
				unit: 'km/h',
				limit: 62,
			},
		])
	})

	it('flags heat from a high of 32 and cold from a high of 0', () => {
		expect(names({ highC: 31.9 })).toEqual([])
		expect(judgeDay({ ...mild, highC: 32 })).toEqual([
			{
				flag: 'heat',
				value: 32,
				unit: '°C',
				limit: 32,
			},
		])
		expect(names({ highC: 0.1, lowC: -12 })).toEqual([])
		expect(judgeDay({ ...mild, highC: 0, lowC: -4 })).toEqual([
			{
				flag: 'cold',
				value: 0,
				unit: '°C',
				limit: 0,
			},
		])
		expect(names({ highC: -3, lowC: -9 })).toEqual(['cold'])
	})

	it('flags poor air from an index of 60, only when the air is known', () => {
		expect(names({}, { europeanAqi: 59 })).toEqual([])
		expect(judgeDay(mild, { europeanAqi: 60 })).toEqual([
			{
				flag: 'poor-air',
				value: 60,
				unit: 'EAQI',
				limit: 60,
			},
		])
		expect(names({}, { europeanAqi: null })).toEqual([])
		expect(names({})).toEqual([])
	})

	it('flags UV from 8, from the forecast or the air, whichever is higher', () => {
		expect(names({ uvIndex: 7.9 })).toEqual([])
		expect(judgeDay({ ...mild, uvIndex: 8 })).toEqual([
			{
				flag: 'high-uv',
				value: 8,
				unit: 'UV index',
				limit: 8,
			},
		])
		expect(judgeDay({ ...mild, uvIndex: 5 }, { europeanAqi: null, uvIndex: 9.5 })).toEqual([
			{
				flag: 'high-uv',
				value: 9.5,
				unit: 'UV index',
				limit: 8,
			},
		])
		expect(judgeDay({ ...mild, uvIndex: 10 }, { europeanAqi: null, uvIndex: 9.5 })[0]!.value).toBe(10)
		expect(names({ uvIndex: null })).toEqual([])
		expect(names({ uvIndex: null }, { europeanAqi: null, uvIndex: null })).toEqual([])
	})

	it('gives several flags on a day that earns them, in a fixed order', () => {
		expect(names({
			rainMm: 30,
			windKmh: 80,
			highC: 35,
			uvIndex: 11,
		}, { europeanAqi: 85 })).toEqual([
			'rain',
			'storm',
			'heat',
			'poor-air',
			'high-uv',
		])
	})
})

describe('judgeAir', () => {
	it('judges the air alone', () => {
		expect(judgeAir({ europeanAqi: 72, uvIndex: 3 }).map(flag => flag.flag)).toEqual(['poor-air'])
		expect(judgeAir({ europeanAqi: null })).toEqual([])
	})
})

describe('a forecast day', () => {
	const daily = dailySchema.parse({
		time: ['2027-07-01', '2027-07-02', '2027-07-03'],
		weather_code: [0, 95, 63],
		temperature_2m_max: [33.5, 24, 19],
		temperature_2m_min: [21, 17, 14],
		precipitation_sum: [0, 3, 12.5],
		precipitation_probability_max: [0, 80, null],
		wind_speed_10m_max: [10, 20, 45],
		uv_index_max: [9.1, null, 3],
		sunrise: ['2027-07-01T06:15', '2027-07-02T06:15', '2027-07-03T06:16'],
		sunset: ['2027-07-01T21:05', '2027-07-02T21:05', '2027-07-03T21:04'],
	})

	it('carries its flags, and an empty list when there is nothing to warn of', () => {
		const days = toForecastDays(daily, '2027-07-01', '2027-07-03')

		expect(days.map(day => day.flags.map(flag => `${flag.flag} ${flag.value} ${flag.unit}`))).toEqual([
			['heat 33.5 °C', 'high-uv 9.1 UV index'],
			['rain 80 %', 'storm 20 km/h'],
			['rain 12.5 mm', 'wind 45 km/h'],
		])
		expect(days[1]!.flags[1]).toHaveProperty('because', 'thunderstorm')
	})
})
