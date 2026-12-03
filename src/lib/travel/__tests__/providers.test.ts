import { describe, expect, it } from 'vitest'
import { conditionsOf, toForecastDays } from '../forecast'
import { toSections } from '../guide'
import { toPlace } from '../places'
import { toTravelTimes } from '../routes'

const at = '2026-12-03T22:00:00.000Z'

describe('toPlace', () => {
	const wildmosers = {
		place_id: 'p1',
		name: 'Wildmosers',
		lat: 48.1369708,
		lon: 11.5753532,
		distance: 28,
		formatted: 'Wildmosers, Marienplatz 22, 80331 Munich, Germany',
		address_line2: 'Marienplatz 22, 80331 Munich, Germany',
		categories: [
			'catering',
			'catering.restaurant',
			'vegan',
			'vegetarian',
			'wheelchair',
			'wheelchair.yes',
		],
		website: 'https://wildmosers.de/',
		catering: {
			diet: { vegan: true, vegetarian: true, halal: false },
		},
	}

	it('keeps what the map says and where it came from', () => {
		expect(toPlace(wildmosers, at)).toEqual({
			id: 'p1',
			name: 'Wildmosers',
			kinds: ['catering', 'catering.restaurant'],
			lat: 48.1369708,
			lon: 11.5753532,
			address: 'Marienplatz 22, 80331 Munich, Germany',
			distanceM: 28,
			website: 'https://wildmosers.de/',
			wheelchair: 'yes',
			diets: ['vegan', 'vegetarian'],
			source: 'OpenStreetMap via Geoapify',
			retrievedAt: at,
		})
	})

	it('leaves out what the map does not say instead of guessing', () => {
		const place = toPlace({
			place_id: 'p2',
			name: 'Bench',
			lat: 1,
			lon: 2,
			categories: ['tourism'],
		}, at)

		expect(place).not.toHaveProperty('openingHours')
		expect(place).not.toHaveProperty('wheelchair')
		expect(place).not.toHaveProperty('diets')
		expect(place).not.toHaveProperty('website')
	})

	it('puts the English name first and keeps the local one', () => {
		expect(toPlace({
			place_id: 'p5',
			name: '艋舺龍山寺',
			name_international: { en: 'Longshan Temple' },
			lat: 1,
			lon: 2,
		}, at)?.name).toBe('Longshan Temple (艋舺龍山寺)')
		expect(toPlace({
			place_id: 'p6',
			name: 'Ratskeller',
			name_international: { en: 'Ratskeller' },
			lat: 1,
			lon: 2,
		}, at)?.name).toBe('Ratskeller')
	})

	it('drops a place without a name, without a position, or one that closed down', () => {
		expect(toPlace({ place_id: 'p3', lat: 1, lon: 2 }, at)).toBeUndefined()
		expect(toPlace({ place_id: 'p4', name: 'Nowhere' }, at)).toBeUndefined()
		expect(toPlace({ ...wildmosers, disused: true }, at)).toBeUndefined()
	})
})

describe('toTravelTimes', () => {
	it('turns seconds and metres into minutes and kilometres', () => {
		const times = toTravelTimes('walk', {
			durations: [
				[0, 4267.43],
				[4267.43, 0],
			],
			distances: [
				[0, 5927.12],
				[5927.12, 0],
			],
		}, at)

		expect(times.minutes).toEqual([
			[0, 71],
			[71, 0],
		])
		expect(times.km).toEqual([
			[0, 5.9],
			[5.9, 0],
		])
		expect(times.mode).toBe('walk')
	})

	it('keeps a pair without a way as unknown, not as zero', () => {
		const times = toTravelTimes('drive', {
			durations: [
				[0, null],
				[null, 0],
			],
			distances: [
				[0, null],
				[null, 0],
			],
		}, at)

		expect(times.minutes[0][1]).toBeNull()
		expect(times.km[1][0]).toBeNull()
	})

	it('fails on an answer without a matrix', () => {
		expect(() => toTravelTimes('walk', {
			error: { message: 'Point 1 not routable' },
		}, at)).toThrow('Point 1 not routable')
	})
})

describe('toForecastDays', () => {
	const daily = {
		time: ['2026-12-03', '2026-12-04', '2026-12-05'],
		weather_code: [77, 0, 45],
		temperature_2m_max: [0.2, 3, 0.1],
		temperature_2m_min: [-2.5, -3.4, -2.5],
		precipitation_sum: [0, 0, 1.2],
		precipitation_probability_max: [0, null, 40],
		wind_speed_10m_max: [6.2, 7, 9.4],
		uv_index_max: [1.55, 1.5, null],
		sunrise: ['2026-12-03T07:45', '2026-12-04T07:46', '2026-12-05T07:47'],
		sunset: ['2026-12-03T16:21', '2026-12-04T16:21', '2026-12-05T16:20'],
	}

	it('keeps only the asked days', () => {
		const days = toForecastDays(daily, '2026-12-04', '2026-12-05')

		expect(days.map(day => day.date)).toEqual(['2026-12-04', '2026-12-05'])
		expect(days[0]).toMatchObject({
			conditions: 'clear',
			highC: 3,
			lowC: -3.4,
			sunrise: '07:46',
			sunset: '16:21',
		})
	})

	it('keeps a missing value unknown', () => {
		const [, second, third] = toForecastDays(daily, '2026-12-03', '2026-12-05')

		expect(second.rainChance).toBeNull()
		expect(third.uvIndex).toBeNull()
	})

	it('names weather codes', () => {
		expect(conditionsOf(77)).toBe('snow')
		expect(conditionsOf(95)).toBe('thunderstorm')
		expect(conditionsOf(1234)).toBe('unknown')
	})
})

describe('toSections', () => {
	it('cuts a guide at its top-level headings and keeps deeper ones inside', () => {
		const guide = toSections('Munich is the capital of Bavaria.\n\n== Get around ==\nThe MVV runs it.\n\n=== By bike ===\nFlat and easy.\n\n== See ==\n\n\n\nThe Frauenkirche.\n\n== Go next ==\n')

		expect(guide.intro).toBe('Munich is the capital of Bavaria.')
		expect(guide.sections).toEqual([
			{ heading: 'Get around', text: 'The MVV runs it.\n\nBy bike:\nFlat and easy.' },
			{ heading: 'See', text: 'The Frauenkirche.' },
		])
	})
})
