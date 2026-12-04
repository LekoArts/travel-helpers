import type { Stop } from '../../trips/plan'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { searchTransitTool } from '../../../mastra/tools/search-transit-tool'
import { DAILY_LIMITS, LookupError } from '../../cache'
import { database } from '../../db'
import { measurePlan } from '../../trips/plan'
import { inKorea, kakaoPlaces, kakaoRoutes, toKakaoPlaces, toKakaoRoutes } from '../kakao'
import { findPlaces } from '../places'
import { connectionFor } from '../transit'

vi.mock('../../db', async () => {
	const { createClient } = await import('@libsql/client')
	return {
		database: createClient({ url: ':memory:' }),
	}
})

const seoul = { lat: 37.5547, lon: 126.9707 }
const lisbon = { lat: 38.7139, lon: -9.1394 }

/** The shape of Kakao's documented answer to a place search. Not read live: no key. */
function page(ids: number[], last = true) {
	return {
		meta: {
			same_name: null,
			pageable_count: ids.length,
			total_count: ids.length,
			is_end: last,
		},
		documents: ids.map(id => ({
			place_name: `식당 ${id}`,
			distance: String(id * 10),
			place_url: `http://place.map.kakao.com/${id}`,
			category_name: '음식점 > 한식 > 육류,고기',
			address_name: '서울 중구 봉래동2가 122',
			road_address_name: id % 2
				? '서울 중구 한강대로 405'
				: '',
			id: String(id),
			phone: '02-000-0000',
			category_group_code: 'FD6',
			category_group_name: '음식점',
			x: '126.97070',
			y: '37.55470',
		})),
	}
}
/** Kakao's documented answer to a route search. */
const routes = {
	status: 'OK',
	properties: {
		total: 2,
		bus: 1,
		subway: 1,
		busAndSubway: 0,
		landingURL: 'https://map.kakao.com/link/by/traffic/a,37.5,127.1/b,37.4,127.1',
	},
	routes: [
		{
			properties: {
				type: 'BUS',
				totalDistance: 5013,
				totalTime: 2115,
				transfers: 0,
				fare: { value: 1350 },
			},
			steps: [
				{
					properties: {
						guidance: '도보',
						type: 'WALKING',
						distance: 200,
						time: 180,
					},
				},
				{
					properties: {
						guidance: '마을 76 (판교역동편 > 성남시청전면)',
						type: 'BUS',
						distance: 4127,
						time: 1158,
						stops: [
							{ name: '판교역동편' },
							{ name: '봇들마을' },
							{ name: '성남시청전면' },
						],
						vehicles: [
							{ name: '76', type: '마을' },
							{ name: '76', type: '마을' },
							{ name: '330' },
						],
					},
					path: {
						points: [
							[127.1, 37.3],
						],
					},
				},
			],
		},
		{
			properties: {
				type: 'SUBWAY',
				totalDistance: 6000,
				totalTime: 1500,
				transfers: 1,
			},
			steps: [
				{
					properties: {
						type: 'SUBWAY',
						time: 1500,
						stops: [
							{ name: '판교' },
							{ name: '모란' },
						],
						vehicles: [
							{ name: '경강선', type: '' },
						],
					},
				},
			],
		},
	],
}

type Fetched = ReturnType<typeof vi.fn<(url: URL | string, init?: RequestInit) => Promise<Response>>>
const PROVIDERS = ['kakao-keyword', 'kakao-category', 'kakao-transit'] as const
const limits = PROVIDERS.map(provider => DAILY_LIMITS[provider]!)
const to = (fetched: Fetched, host: string) => fetched.mock.calls.filter(([url]) => String(url).includes(host))
const stored = async () => (await database.execute('SELECT count(*) AS n FROM lookup_cache WHERE provider LIKE \'kakao-%\'')).rows[0]!.n

describe('kakao', () => {
	let fetched: Fetched
	/** Kakao answers with `kakao`, Geoapify with one place 5 m away, anything else with nothing. */
	const answers = (kakao: (url: URL) => unknown, status = 200) => {
		fetched = vi.fn(async (url) => {
			const asked = new URL(String(url))
			if (asked.host === 'dapi.kakao.com')
				return new Response(JSON.stringify(kakao(asked)), { status })
			if (asked.host === 'api.geoapify.com') {
				return new Response(JSON.stringify({
					features: [
						{
							properties: {
								place_id: `g${asked.searchParams.get('categories')}`,
								name: 'From the other map',
								lat: 37.5,
								lon: 126.9,
								distance: 5,
							},
						},
					],
				}))
			}
			return new Response('{}')
		})
		vi.stubGlobal('fetch', fetched)
	}

	beforeEach(() => {
		vi.stubEnv('KAKAO_REST_API_KEY', 'kakao-test-key')
		vi.stubEnv('GEOAPIFY_API_KEY', 'geoapify-test-key')
		for (const provider of PROVIDERS)
			DAILY_LIMITS[provider] = 1000
	})
	afterEach(() => {
		vi.unstubAllGlobals()
		vi.unstubAllEnvs()
		PROVIDERS.forEach((provider, i) => DAILY_LIMITS[provider] = limits[i]!)
	})

	it('takes Seoul, Busan and Jeju for South Korea, and Lisbon, Tokyo and Pyongyang not', () => {
		expect([
			seoul,
			{ lat: 35.1796, lon: 129.0756 },
			{ lat: 33.4996, lon: 126.5312 },
		].map(inKorea)).toEqual([true, true, true])
		expect([
			lisbon,
			{ lat: 35.6762, lon: 139.6503 },
			{ lat: 39.0392, lon: 125.7625 },
		].map(inKorea)).toEqual([false, false, false])
	})

	it('reads a place with its Korean name, its road address, its position as numbers and its Kakao page', () => {
		expect(toKakaoPlaces(page([1, 2]), 'kakao-category', '2026-12-04T09:00:00.000Z')).toEqual({
			last: true,
			places: [
				{
					id: 'kakao:1',
					name: '식당 1',
					kinds: ['음식점', '한식', '육류,고기'],
					address: '서울 중구 한강대로 405',
					lat: 37.5547,
					lon: 126.9707,
					distanceM: 10,
					website: 'https://place.map.kakao.com/1',
					source: 'Kakao Map',
					retrievedAt: '2026-12-04T09:00:00.000Z',
				},
				// No road address: the land-lot one.
				expect.objectContaining({ id: 'kakao:2', address: '서울 중구 봉래동2가 122' }),
			],
		})
	})

	it('refuses an answer that is not in the documented shape', () => {
		for (const answer of [
			undefined,
			{},
			{
				meta: { is_end: true },
				documents: [
					{
						id: '1',
						place_name: 'x',
						x: 'east',
						y: '37.5',
					},
				],
			},
		]) {
			expect(() => toKakaoPlaces(answer, 'kakao-category', '')).toThrow(expect.objectContaining({ kind: 'upstream-invalid' }))
		}
	})

	it('asks by category around the point, nearest first, with the key in a header and not in the address', async () => {
		answers(() => page([3, 1, 2]))

		const places = await kakaoPlaces({
			around: seoul,
			kinds: ['restaurants'],
			radiusM: 500,
			limit: 10,
		})

		expect(places.map(place => place.id)).toEqual(['kakao:1', 'kakao:2', 'kakao:3'])
		const [[url, init]] = to(fetched, 'dapi.kakao.com') as [[string, RequestInit]]
		const asked = new URL(String(url))
		expect(asked.pathname).toBe('/v2/local/search/category.json')
		expect(Object.fromEntries(asked.searchParams)).toEqual({
			category_group_code: 'FD6',
			x: '126.97070',
			y: '37.55470',
			radius: '500',
			sort: 'distance',
			size: '15',
			page: '1',
		})
		expect(new Headers(init.headers).get('Authorization')).toBe('KakaoAK kakao-test-key')
		expect(String(url)).not.toContain('kakao-test-key')
	})

	it('asks by keyword when a name is given, and reads on to a second page only as far as the limit needs', async () => {
		answers(url => page(url.searchParams.get('page') === '1'
			? Array.from({ length: 15 }, (_, i) => i + 1)
			: [16, 17], url.searchParams.get('page') !== '1'))

		const places = await kakaoPlaces({
			around: seoul,
			kinds: ['restaurants'],
			radiusM: 2000,
			limit: 16,
			name: '명동교자',
		})

		expect(places).toHaveLength(16)
		const asked = to(fetched, 'dapi.kakao.com').map(([url]) => new URL(String(url)))
		expect(asked.map(url => [
			url.pathname,
			url.searchParams.get('query'),
			url.searchParams.get('page'),
		])).toEqual([
			['/v2/local/search/keyword.json', '명동교자', '1'],
			['/v2/local/search/keyword.json', '명동교자', '2'],
		])
	})

	it('keeps nothing Kakao said, and asks again the next time', async () => {
		answers(() => page([1]))
		const search = {
			around: seoul,
			kinds: ['cafes' as const],
			radiusM: 300,
			limit: 5,
		}

		await kakaoPlaces(search)
		await kakaoPlaces(search)

		expect(to(fetched, 'dapi.kakao.com')).toHaveLength(2)
		expect(await stored()).toBe(0)
	})

	it('sends no request without a key, and none past the day\'s cap', async () => {
		answers(() => page([1]))
		vi.stubEnv('KAKAO_REST_API_KEY', '')
		await expect(kakaoPlaces({
			around: seoul,
			kinds: ['cafes'],
			radiusM: 300,
			limit: 5,
		})).rejects.toMatchObject({ kind: 'not-configured' })
		await expect(kakaoRoutes({ from: seoul, to: seoul })).rejects.toMatchObject({ kind: 'not-configured' })

		vi.stubEnv('KAKAO_REST_API_KEY', 'kakao-test-key')
		DAILY_LIMITS['kakao-category'] = 0
		await expect(kakaoPlaces({
			around: seoul,
			kinds: ['cafes'],
			radiusM: 300,
			limit: 5,
		})).rejects.toMatchObject({ kind: 'quota' })

		expect(to(fetched, 'dapi.kakao.com')).toHaveLength(0)
	})

	it('names Kakao\'s own refusal past the free requests as a used-up limit', async () => {
		answers(() => ({ code: -10, msg: 'API limit has been exceeded.' }), 400)

		await expect(kakaoPlaces({
			around: seoul,
			kinds: ['cafes'],
			radiusM: 300,
			limit: 5,
		})).rejects.toMatchObject({ kind: 'quota' })
	})

	describe('in findPlaces', () => {
		const search = { around: seoul, radiusM: 1000, limit: 10 }

		it('answers from Kakao in South Korea and leaves the other map alone', async () => {
			answers(() => page([1, 2]))

			const places = await findPlaces({
				...search,
				kinds: ['restaurants'],
			})

			expect(places.map(place => place.source)).toEqual(['Kakao Map', 'Kakao Map'])
			expect(to(fetched, 'api.geoapify.com')).toHaveLength(0)
		})

		it('asks the other map for the kinds Kakao has no category for, and puts both in one nearest-first list', async () => {
			answers(() => page([1]))

			const places = await findPlaces({
				...search,
				kinds: ['restaurants', 'viewpoints'],
			})

			expect(places.map(place => [place.name, place.distanceM])).toEqual([
				['From the other map', 5],
				['식당 1', 10],
			])
			expect(new URL(String(to(fetched, 'api.geoapify.com')[0]![0])).searchParams.get('categories')).toBe('tourism.attraction.viewpoint')
		})

		it('does not ask Kakao outside South Korea, without a key, for the notable order, or for kinds it has no category for', async () => {
			answers(() => page([1]))

			await findPlaces({
				...search,
				around: lisbon,
				kinds: ['restaurants'],
			})
			await findPlaces({
				...search,
				kinds: ['sights'],
				rank: 'notable',
			})
			await findPlaces({
				...search,
				kinds: ['beaches'],
			})
			vi.stubEnv('KAKAO_REST_API_KEY', '')
			await findPlaces({
				...search,
				kinds: ['cafes'],
			})

			expect(to(fetched, 'dapi.kakao.com')).toHaveLength(0)
			expect(to(fetched, 'api.geoapify.com')).toHaveLength(4)
		})

		it('falls back to the other map for every kind when Kakao fails or finds nothing', async () => {
			answers(() => ({}), 500)
			expect((await findPlaces({
				...search,
				kinds: ['lodging'],
			})).map(place => place.name)).toEqual(['From the other map'])

			answers(() => page([]))
			expect((await findPlaces({
				...search,
				radiusM: 1500,
				kinds: ['lodging'],
			})).map(place => place.name)).toEqual(['From the other map'])
		})
	})

	describe('routes', () => {
		it('reads routes quickest first, with minutes, changes, the fare, the lines and the first and last stop', () => {
			expect(toKakaoRoutes(routes, '2026-12-04T09:00:00.000Z')).toEqual({
				routes: [
					{
						minutes: 25,
						transfers: 1,
						fareKrw: null,
						steps: [
							{
								mode: 'SUBWAY',
								minutes: 25,
								lines: ['경강선'],
								from: '판교',
								to: '모란',
							},
						],
					},
					{
						minutes: 35,
						transfers: 0,
						fareKrw: 1350,
						steps: [
							{
								mode: 'WALKING',
								minutes: 3,
								lines: [],
								from: null,
								to: null,
							},
							{
								mode: 'BUS',
								minutes: 19,
								lines: ['76 (마을)', '330'],
								from: '판교역동편',
								to: '성남시청전면',
							},
						],
					},
				],
				link: 'https://map.kakao.com/link/by/traffic/a,37.5,127.1/b,37.4,127.1',
				source: 'Kakao Map',
				retrievedAt: '2026-12-04T09:00:00.000Z',
			})
		})

		it('says no route for Kakao\'s statuses other than OK, and refuses an unreadable answer', () => {
			for (const status of [
				'NO_RESULTS',
				'STARTNODES_NULL',
				'ENDNODES_NULL',
				'EQUAL_POINTS',
			])
				expect(() => toKakaoRoutes({ status, properties: {} }, '')).toThrow(expect.objectContaining({ kind: 'unsupported-region' }))
			expect(() => toKakaoRoutes({ routes: [] }, '')).toThrow(expect.objectContaining({ kind: 'upstream-invalid' }))
		})

		it('asks with longitude as x and latitude as y, and no date or time', async () => {
			answers(() => routes)

			await kakaoRoutes({
				from: seoul,
				to: { lat: 37.4979, lon: 127.0276 },
			})

			const asked = new URL(String(to(fetched, 'dapi.kakao.com')[0]![0]))
			expect(asked.pathname).toBe('/v2/routing/publictraffic')
			expect(Object.fromEntries(asked.searchParams)).toEqual({
				start_x: '126.97070',
				start_y: '37.55470',
				end_x: '127.02760',
				end_y: '37.49790',
			})
		})
	})

	describe('in search_transit', () => {
		const search = (from: object, to: object) => searchTransitTool.execute!({
			from,
			to,
			date: '2026-12-08',
			time: '10:00',
		} as never, {} as never) as Promise<{ status: string, errorMessage?: string, result?: Record<string, unknown> }>
		/** Transitous with no itinerary and no station near; Kakao with `kakao`. */
		const world = (kakao: unknown) => {
			fetched = vi.fn(async (url) => {
				const asked = new URL(String(url))
				if (asked.host === 'dapi.kakao.com')
					return new Response(JSON.stringify(kakao))
				if (asked.host === 'api.transitous.org') {
					return new Response(JSON.stringify(asked.pathname.endsWith('/stops')
						? []
						: { itineraries: [] }))
				}
				return new Response(JSON.stringify({ timezone: 'Asia/Seoul' }))
			})
			vi.stubGlobal('fetch', fetched)
		}
		const gangnam = { name: 'Gangnam', lat: 37.4979, lon: 127.0276 }

		it('gives Kakao\'s routes when no timetable has a connection in South Korea, and says they are for no time', async () => {
			world(routes)

			const answer = await search({ name: 'Seoul Station', ...seoul }, gangnam)

			expect(answer.status).toBe('success')
			expect(answer.result).toMatchObject({
				source: 'Kakao Map',
				link: expect.stringContaining('map.kakao.com'),
			})
			expect(answer.result!.routes).toHaveLength(2)
			expect(answer.result!.timetable).toMatch(/No public transport connection.*no date and no time/)
			expect(answer.result).not.toHaveProperty('connections')
		})

		it('stays with "no connection" when Kakao has no route either, outside South Korea, and without a key', async () => {
			world({ status: 'NO_RESULTS', properties: {} })
			expect(await search({ name: 'Seoul Station', lat: 37.5548, lon: 126.9708 }, gangnam)).toMatchObject({
				status: 'error',
				errorMessage: expect.stringContaining('No public transport connection'),
			})

			world(routes)
			expect((await search({ name: 'Rossio', ...lisbon }, { name: 'Belém', lat: 38.6916, lon: -9.216 })).status).toBe('error')
			vi.stubEnv('KAKAO_REST_API_KEY', '')
			expect((await search({ name: 'Seoul Station', lat: 37.5549, lon: 126.9709 }, gangnam)).status).toBe('error')
			expect(to(fetched, 'dapi.kakao.com')).toHaveLength(0)
		})

		it('does not answer from Kakao when the timetable service is down or its day is used up: that is not "no connection"', async () => {
			fetched = vi.fn(async (url) => {
				const asked = new URL(String(url))
				if (asked.host === 'dapi.kakao.com')
					return new Response(JSON.stringify(routes))
				if (asked.host === 'api.transitous.org')
					return new Response('down', { status: 503 })
				return new Response(JSON.stringify({ timezone: 'Asia/Seoul' }))
			})
			vi.stubGlobal('fetch', fetched)

			const down = await search({ name: 'Seoul Station', lat: 37.5551, lon: 126.9711 }, gangnam)

			expect(down.status).toBe('error')
			expect(down.errorMessage).not.toMatch(/No public transport connection/)
			expect(to(fetched, 'api.transitous.org')).not.toHaveLength(0)

			const cap = DAILY_LIMITS.transitous
			DAILY_LIMITS.transitous = 0
			try {
				world(routes)
				const usedUp = await search({ name: 'Seoul Station', lat: 37.5552, lon: 126.9712 }, gangnam)
				expect(usedUp.status).toBe('error')
				expect(usedUp.errorMessage).toMatch(/limit/i)
				expect(to(fetched, 'api.transitous.org')).toHaveLength(0)
			}
			finally {
				DAILY_LIMITS.transitous = cap
			}
			expect(to(fetched, 'dapi.kakao.com')).toHaveLength(0)
		})
	})

	it('stays out of a day plan: a way by public transport without a timetable is left unmeasured, and Kakao is not asked', async () => {
		fetched = vi.fn(async (url) => {
			const asked = new URL(String(url))
			if (asked.host === 'dapi.kakao.com')
				return new Response(JSON.stringify(routes))
			if (asked.host === 'api.transitous.org')
				return new Response(JSON.stringify({ itineraries: [] }))
			return new Response(JSON.stringify({ timezone: 'Asia/Seoul' }))
		})
		vi.stubGlobal('fetch', fetched)
		const stop = (name: string, start: string, end: string, at: { lat: number, lon: number }, arriveBy: 'transit' | null): Stop => ({
			name,
			kind: 'sight',
			start,
			end,
			...at,
			arriveBy,
			fixed: false,
			note: '',
			openingHours: null,
			hoursSource: 'none',
		})

		const legs = await measurePlan({
			days: [
				{
					date: '2026-12-08',
					theme: 'Seoul',
					stops: [
						stop('Seoul Station', '09:00', '10:00', { lat: 37.5553, lon: 126.9713 }, null),
						stop('Gangnam', '11:00', '12:00', { lat: 37.4979, lon: 127.0276 }, 'transit'),
					],
				},
			],
			assumptions: [],
			unknowns: [],
		}, async () => {
			throw new Error('a way by public transport is never measured as a walk or a drive')
		}, undefined, connectionFor)

		expect(to(fetched, 'api.transitous.org')).not.toHaveLength(0)
		expect(to(fetched, 'dapi.kakao.com')).toHaveLength(0)
		expect(legs).toHaveLength(1)
		expect(legs[0]).toMatchObject({ mode: 'transit', minutes: null })
		expect(legs[0]!.measured).not.toBe('timetable')
	})

	it('is a LookupError when it fails, so a tool can word it', async () => {
		answers(() => ({}), 503)
		await expect(kakaoRoutes({ from: seoul, to: lisbon })).rejects.toBeInstanceOf(LookupError)
	})
})
