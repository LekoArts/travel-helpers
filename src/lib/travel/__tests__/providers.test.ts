import { afterEach, describe, expect, it, vi } from 'vitest'
import { conditionsOf, dailySchema, toForecastDays, whyNoDays } from '../forecast'
import { answerSchema, toSections } from '../guide'
import { byNotability, findPlaces, locationsSchema, placesSchema, toPlace } from '../places'
import { toTravelTimes } from '../routes'

vi.mock('../../db', async () => {
	const { createClient } = await import('@libsql/client')
	return {
		database: createClient({ url: ':memory:' }),
	}
})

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

	it('drops a place without a name, or one that closed down', () => {
		expect(toPlace({ place_id: 'p3', lat: 1, lon: 2 }, at)).toBeUndefined()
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
		}, at)).toThrow('no usable travel times')
		expect(() => toTravelTimes('walk', undefined, at)).toThrow('no usable travel times')
	})

	it('fails on a cell that is not a number, and on a matrix of the wrong size', () => {
		const two = [
			[0, 60],
			[60, 0],
		]
		expect(() => toTravelTimes('walk', {
			durations: [
				[0, '60'],
				[60, 0],
			],
			distances: two,
		}, at, 2)).toThrow('no usable travel times')
		expect(() => toTravelTimes('walk', { durations: two, distances: two }, at, 3)).toThrow('no usable travel times')
		expect(() => toTravelTimes('walk', {
			durations: two,
			distances: [
				[0, 60],
				[60],
			],
		}, at, 2)).toThrow('no usable travel times')
		expect(toTravelTimes('walk', { durations: two, distances: two }, at, 2).minutes).toEqual([
			[0, 1],
			[1, 0],
		])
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

describe('what is checked before an answer is stored', () => {
	const daily = {
		time: ['2027-03-01', '2027-03-02'],
		weather_code: [0, 3],
		temperature_2m_max: [10, 11],
		temperature_2m_min: [1, 2],
		precipitation_sum: [0, 1],
		precipitation_probability_max: [null, 40],
		wind_speed_10m_max: [10, 12],
		uv_index_max: [null, 3],
		sunrise: ['2027-03-01T06:50', '2027-03-02T06:48'],
		sunset: ['2027-03-01T18:00', '2027-03-02T18:02'],
	}

	it('takes a forecast with gaps and leaves out the day it cannot read', () => {
		const gappy = dailySchema.parse({
			...daily,
			temperature_2m_max: [10, null],
		})

		expect(toForecastDays(gappy, '2027-03-01', '2027-03-02').map(day => day.date)).toEqual(['2027-03-01'])
		expect(toForecastDays(dailySchema.parse({
			...daily,
			uv_index_max: [null, null],
		}), '2027-03-01', '2027-03-02').map(day => day.date)).toEqual(['2027-03-01', '2027-03-02'])
	})

	it('gives no sunrise or sunset for a day without one', () => {
		const polar = dailySchema.parse({
			...daily,
			sunrise: ['2027-03-01T00:00', null],
			sunset: ['2027-03-01T00:00', '2027-03-02T18:02'],
		})

		expect(toForecastDays(polar, '2027-03-01', '2027-03-02').map(day => [day.sunrise, day.sunset])).toEqual([
			[null, null],
			[null, '18:02'],
		])
	})

	it('refuses a forecast with a list missing, too short or of the wrong kind', () => {
		const { sunset, ...without } = daily

		expect(dailySchema.safeParse(without).success).toBe(false)
		expect(dailySchema.safeParse({
			...daily,
			wind_speed_10m_max: [10],
		}).success).toBe(false)
		expect(dailySchema.safeParse({
			...daily,
			weather_code: ['0', '3'],
		}).success).toBe(false)
		expect(dailySchema.safeParse({ ...daily, time: [] }).success).toBe(false)
		expect(sunset).toHaveLength(2)
	})

	it('refuses a map answer without its list, and keeps only what is read', () => {
		expect(locationsSchema.safeParse({}).success).toBe(false)
		expect(placesSchema.safeParse({ features: 'none' }).success).toBe(false)
		expect(locationsSchema.parse({
			results: [
				{ lat: 1, lon: 2, country_code: 123 },
			],
		}).results[0]).toEqual({ lat: 1, lon: 2 })
		// An entry without a usable position or id makes the whole answer unusable, so a stored one is kept.
		expect(locationsSchema.safeParse({
			results: [{}],
		}).success).toBe(false)
		expect(locationsSchema.safeParse({
			results: [
				{ lat: '1', lon: 2 },
			],
		}).success).toBe(false)
		expect(locationsSchema.safeParse({
			results: [
				{ lat: 91, lon: 2 },
			],
		}).success).toBe(false)
		expect(locationsSchema.safeParse({ results: [] }).success).toBe(true)
		expect(placesSchema.safeParse({
			features: [
				{
					properties: { name: 'A', lat: 1, lon: 2 },
				},
			],
		}).success).toBe(false)
		expect(placesSchema.safeParse({
			features: [
				{
					properties: { place_id: 'a', lat: 1, lon: 200 },
				},
			],
		}).success).toBe(false)
		expect(placesSchema.safeParse({ features: [] }).success).toBe(true)
		expect(placesSchema.safeParse({
			features: [{}],
		}).success).toBe(false)
		expect(placesSchema.parse({
			features: [
				{
					properties: {
						place_id: 'a',
						name: 'A',
						lat: 1,
						lon: 2,
						datasource: { raw: {} },
					},
				},
			],
		})).toEqual({
			features: [
				{
					properties: {
						place_id: 'a',
						name: 'A',
						lat: 1,
						lon: 2,
					},
				},
			],
		})
	})

	it('refuses a guide answer that reports a failure or has a title that is not text', () => {
		expect(answerSchema.safeParse({
			error: { info: 'bad' },
			query: { pages: {} },
		}).success).toBe(false)
		expect(answerSchema.safeParse({
			query: {
				pages: {
					1: { title: 5, extract: 'x' },
				},
			},
		}).success).toBe(false)
		expect(answerSchema.safeParse({}).success).toBe(false)
		expect(answerSchema.safeParse({
			batchcomplete: '',
			query: {
				pages: {
					'-1': { title: 'Nowhere', missing: '' },
				},
			},
		}).success).toBe(true)
	})
})

describe('whyNoDays', () => {
	const dates = ['2026-12-04', '2026-12-05', '2026-12-06']

	it('tells a day the forecast has no numbers for from a day outside it', () => {
		expect(whyNoDays(dates, '2026-12-05', '2026-12-05')).toBe('gap')
		expect(whyNoDays(dates, '2026-12-07', '2026-12-09')).toBe('far')
		expect(whyNoDays(dates, '2026-12-01', '2026-12-03')).toBe('past')
	})
})

describe('a map entry filled in oddly', () => {
	it('loses the odd field and keeps the place', () => {
		const { features } = placesSchema.parse({
			features: [
				{
					properties: {
						place_id: 'a',
						name: 'Cafe',
						lat: 1,
						lon: 2,
						website: null,
						disused: 'yes',
						facilities: { wheelchair: 'limited' },
						catering: {
							diet: { vegan: true, halal: 'only', kosher: false },
						},
					},
				},
			],
		})
		const place = toPlace(features[0]!.properties, at)
		expect(place).toMatchObject({
			name: 'Cafe',
			diets: ['vegan'],
		})
		expect(place).not.toHaveProperty('website')
		expect(place).not.toHaveProperty('wheelchair')
	})
})

describe('places ranked by how well known they are', () => {
	afterEach(() => {
		vi.unstubAllGlobals()
		vi.unstubAllEnvs()
	})

	const feature = (place_id: string, distance: number, wikidata?: string) => ({
		properties: {
			place_id,
			name: place_id,
			lat: 38.71,
			lon: -9.14,
			distance,
			...(wikidata && {
				wiki_and_media: { wikidata },
			}),
		},
	})
	const count = (id: string, links: number) => ({
		item: { value: `http://www.wikidata.org/entity/${id}` },
		links: {
			value: String(links),
		},
	})
	/** The map's answer and Wikidata's, and every request sent. */
	function serve(features: unknown[], counts: unknown[]): URL[] {
		const asked: URL[] = []
		vi.stubEnv('GEOAPIFY_API_KEY', 'test-key')
		vi.stubGlobal('fetch', vi.fn(async (input: URL | string) => {
			const url = new URL(input)
			asked.push(url)
			return new Response(JSON.stringify(url.hostname === 'api.geoapify.com'
				? { features }
				: {
						results: { bindings: counts },
					}))
		}))
		return asked
	}
	const search = {
		kinds: ['sights' as const],
		radiusM: 1500,
	}

	it('keeps the Wikidata entry of a place that has one, and only one that looks like an entry', () => {
		expect(toPlace({
			place_id: 'p',
			name: 'Rossio',
			lat: 1,
			lon: 2,
			wiki_and_media: { wikidata: 'Q1549270' },
		}, at)?.wikidata).toBe('Q1549270')
		expect(toPlace({
			place_id: 'p',
			name: 'Rossio',
			lat: 1,
			lon: 2,
		}, at)).not.toHaveProperty('wikidata')
		expect(placesSchema.parse({
			features: [
				{
					properties: {
						place_id: 'p',
						name: 'Odd',
						lat: 1,
						lon: 2,
						wiki_and_media: { wikidata: 'pt:Rossio' },
					},
				},
			],
		}).features[0]!.properties.wiki_and_media).toEqual({})
	})

	it('puts the best known first, the nearest first among equals, and a place without a count last', () => {
		const place = (id: string, distanceM: number, wikidata?: string) => ({
			...toPlace({
				place_id: id,
				name: id,
				lat: 1,
				lon: 2,
				distance: distanceM,
				...(wikidata && {
					wiki_and_media: { wikidata },
				}),
			}, at)!,
		})

		const ranked = byNotability([
			place('kiosk', 10),
			place('statue', 20, 'Q1'),
			place('far twin', 900, 'Q2'),
			place('castle', 800, 'Q3'),
			place('near twin', 300, 'Q4'),
			place('bench', 5),
			place('unknown to Wikidata', 1, 'Q5'),
		], { Q1: 4, Q2: 30, Q3: 88, Q4: 30 })

		expect(ranked.map(({ name, notability }) => [name, notability])).toEqual([
			['castle', 88],
			['near twin', 30],
			['far twin', 30],
			['statue', 4],
			['unknown to Wikidata', undefined],
			['bench', undefined],
			['kiosk', undefined],
		])
		expect(ranked.at(-1)).not.toHaveProperty('notability')
	})

	it('fetches the widest set for a notable search, counts it in one question, and cuts to the limit after ranking', async () => {
		const asked = serve([
			feature('kiosk', 10),
			feature('statue', 20, 'Q101'),
			feature('castle', 800, 'Q102'),
		], [
			count('Q101', 4),
			count('Q102', 88),
		])

		const places = await findPlaces({
			...search,
			around: { lat: 38.7101, lon: -9.1401 },
			limit: 2,
			rank: 'notable',
		})

		expect(places.map(({ name, notability }) => [name, notability])).toEqual([
			['castle', 88],
			['statue', 4],
		])
		expect(asked.map(url => url.hostname)).toEqual(['api.geoapify.com', 'query.wikidata.org'])
		expect(asked[0]!.searchParams.get('limit')).toBe('40')
		expect(asked[1]!.searchParams.get('query')).toContain('{ wd:Q101 wd:Q102 }')
	})

	it('asks Wikidata nothing for a search by nearness, and adds no count', async () => {
		const asked = serve([
			feature('statue', 20, 'Q103'),
			feature('castle', 800, 'Q104'),
		], [])

		const places = await findPlaces({
			...search,
			around: { lat: 38.7102, lon: -9.1402 },
			limit: 5,
		})

		expect(places.map(place => place.name)).toEqual(['statue', 'castle'])
		expect(places[0]).toMatchObject({ wikidata: 'Q103' })
		expect(places[0]).not.toHaveProperty('notability')
		expect(asked.map(url => url.hostname)).toEqual(['api.geoapify.com'])
		expect(asked[0]!.searchParams.get('limit')).toBe('5')
		expect(asked[0]!.searchParams.has('name')).toBe(false)
	})

	it('passes a name on to the map as its name filter', async () => {
		const asked = serve([
			feature('Bonjardim', 120),
		], [])

		await findPlaces({
			kinds: ['restaurants'],
			radiusM: 1500,
			around: { lat: 38.7103, lon: -9.1403 },
			limit: 5,
			name: ' Bonjardim ',
		})

		expect(asked[0]!.searchParams.get('name')).toBe('Bonjardim')
		expect(asked[0]!.searchParams.get('categories')).toBe('catering.restaurant')
	})

	it('fails a notable search when the counts cannot be had, instead of passing nearness off as notability', async () => {
		vi.stubEnv('GEOAPIFY_API_KEY', 'test-key')
		vi.stubGlobal('fetch', vi.fn(async (input: URL | string) => new URL(input).hostname === 'api.geoapify.com'
			? new Response(JSON.stringify({
					features: [
						feature('statue', 20, 'Q105'),
					],
				}))
			: new Response('busy', { status: 503 })))

		await expect(findPlaces({
			...search,
			around: { lat: 38.7104, lon: -9.1404 },
			limit: 5,
			rank: 'notable',
		})).rejects.toMatchObject({ kind: 'transient', provider: 'wikidata' })
	})
})
