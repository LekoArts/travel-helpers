import { beforeEach, describe, expect, it, vi } from 'vitest'
import { LookupError } from '../../lib/cache'
import { getForecast } from '../../lib/travel/forecast'
import { findLocation } from '../../lib/travel/places'
import { getWeatherData } from '../../lib/travel/weather'
import { weatherTool } from '../tools/weather-tool'

vi.mock('../../lib/travel/places', async original => ({
	...await original<object>(),
	findLocation: vi.fn(),
}))
vi.mock('../../lib/travel/forecast', async original => ({
	...await original<object>(),
	getForecast: vi.fn(),
}))
vi.mock('../../lib/travel/weather', async original => ({
	...await original<object>(),
	getWeatherData: vi.fn(),
}))

const run = (input: Record<string, unknown>) => weatherTool.execute!(input as never, {} as never)
const place = {
	name: 'Lisbon',
	address: 'Lisbon, Portugal',
	lat: 38.7167,
	lon: -9.1333,
	countryCode: 'PT',
	timezone: 'Europe/Lisbon',
	source: 'Open-Meteo',
}

beforeEach(() => {
	vi.clearAllMocks()
	vi.mocked(findLocation).mockResolvedValue(place)
})

describe('weather', () => {
	it('refuses dates that run backwards before looking anything up', async () => {
		expect(await run({ location: 'Lisbon', startDate: '2026-12-12', endDate: '2026-12-10' })).toEqual({
			status: 'error',
			errorMessage: 'The end date must not be before the start date.',
		})
		expect(findLocation).not.toHaveBeenCalled()
	})

	it('refuses a day that is not on the calendar', async () => {
		expect(await run({ location: 'Lisbon', startDate: '2026-02-30', endDate: '2026-03-02' })).toEqual({
			status: 'error',
			errorMessage: 'Use two real dates in YYYY-MM-DD form.',
		})
		expect(findLocation).not.toHaveBeenCalled()
	})

	it('gives the forecast for a date within its reach', async () => {
		vi.mocked(getForecast).mockResolvedValue({
			available: true,
			days: [
				{
					date: '2026-12-10',
					conditions: 'clear',
					highC: 18,
					lowC: 11,
					rainMm: 0,
					rainChance: 0,
					windKmh: 10,
					uvIndex: 2,
					sunrise: '07:30',
					sunset: '17:15',
					flags: [],
				},
			],
			missingDates: ['2026-12-12', '2026-12-13'],
			source: 'Open-Meteo forecast',
			retrievedAt: '2026-12-05T10:00:00.000Z',
		})

		const answer = await run({ location: 'Lisbon', startDate: '2026-12-10', endDate: '2026-12-12' })

		expect(answer).toMatchObject({
			status: 'success',
			result: { kind: 'forecast', place: 'Lisbon, Portugal' },
		})
		expect(answer).toMatchObject({
			result: {
				forecast: {
					missingDates: ['2026-12-12', '2026-12-13'],
				},
			},
		})
		expect(getWeatherData).not.toHaveBeenCalled()
	})

	it('gives typical weather and says why it is not a forecast when the dates are out of reach', async () => {
		vi.mocked(getForecast).mockResolvedValue({ available: false, reason: 'A forecast only reaches 16 days ahead.' })
		vi.mocked(getWeatherData).mockResolvedValue({
			location: { latitude: 38.7167, longitude: -9.1333 },
			dateRange: { start: '2027-06-10', end: '2027-06-12' },
			historical: {
				avgHighTemp: 24,
				avgLowTemp: 16,
				avgMeanTemp: 20,
				avgPrecipitation: 0.2,
				sunnyDaysPercentage: 70,
				rainyDaysPercentage: 10,
				totalDays: 15,
			},
		})

		const answer = await run({ location: 'Lisbon', startDate: '2027-06-10', endDate: '2027-06-12' })

		expect(answer).toMatchObject({
			status: 'success',
			result: { kind: 'typical', forecastUnavailable: 'A forecast only reaches 16 days ahead.' },
		})
	})

	it('returns an error when the place is not on the map', async () => {
		vi.mocked(findLocation).mockResolvedValue(undefined)

		expect(await run({ location: 'Nowhere', startDate: '2026-12-10', endDate: '2026-12-12' })).toEqual({
			status: 'error',
			errorMessage: 'Could not find "Nowhere" on the map',
		})
	})

	it('returns an error instead of throwing when a lookup fails', async () => {
		vi.mocked(getForecast).mockRejectedValue(new LookupError('transient', 'open-meteo'))

		expect(await run({ location: 'Lisbon', startDate: '2026-12-10', endDate: '2026-12-12' })).toEqual({
			status: 'error',
			errorMessage: 'The weather lookup cannot be reached right now. Try again in a minute.',
		})
	})
})
