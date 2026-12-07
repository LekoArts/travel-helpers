import { afterEach, describe, expect, it, vi } from 'vitest'
import { LookupError } from '../../cache'
import { connectionFor, findConnections, PASSED, stationNear, toConnections, toStation } from '../transit'
import { toLocal, toUtc, zoneAt } from '../zones'
// Recorded from api.transitous.org on 2026-12-04, Rossio to Torre de Belém, reduced to the fields kept.
import lisbon from './__fixtures__/transitous-lisbon.json'

// The lookup store of a test file is its own, in memory: files run side by side, and one on disk gets locked.
vi.mock('../../db', async () => {
	const { createClient } = await import('@libsql/client')
	return {
		database: createClient({ url: ':memory:' }),
	}
})

// Tests share the lookup cache on disk: a position nobody asked about before.
const spot = () => ({ lat: 38 + Math.random(), lon: -9 - Math.random() })
const asked = {
	timezone: 'Europe/Lisbon',
	asked: new Date('2026-12-08T10:00:00Z'),
	retrievedAt: '2026-12-04T09:00:00.000Z',
}

describe('toUtc and toLocal', () => {
	it('reads a local time in its zone, in winter and in summer', () => {
		expect(toUtc('2027-01-15T09:30', 'Europe/Berlin')?.toISOString()).toBe('2027-01-15T08:30:00.000Z')
		expect(toUtc('2027-07-15T09:30', 'Europe/Berlin')?.toISOString()).toBe('2027-07-15T07:30:00.000Z')
		expect(toUtc('2027-07-15T09:30', 'Asia/Taipei')?.toISOString()).toBe('2027-07-15T01:30:00.000Z')
		expect(toUtc('2027-07-15T23:30', 'America/Los_Angeles')?.toISOString()).toBe('2027-07-16T06:30:00.000Z')
	})

	it('is right on both sides of a clock change', () => {
		// Berlin goes from 02:00 to 03:00 on 2027-03-28 and from 03:00 back to 02:00 on 2027-10-31.
		expect(toUtc('2027-03-28T01:59', 'Europe/Berlin')?.toISOString()).toBe('2027-03-28T00:59:00.000Z')
		expect(toUtc('2027-03-28T03:00', 'Europe/Berlin')?.toISOString()).toBe('2027-03-28T01:00:00.000Z')
		expect(toUtc('2027-10-31T01:30', 'Europe/Berlin')?.toISOString()).toBe('2027-10-30T23:30:00.000Z')
		expect(toUtc('2027-10-31T03:30', 'Europe/Berlin')?.toISOString()).toBe('2027-10-31T02:30:00.000Z')
	})

	it('puts a time the clock skips an hour later, and takes the first of one it shows twice', () => {
		expect(toUtc('2027-03-28T02:30', 'Europe/Berlin')?.toISOString()).toBe('2027-03-28T01:30:00.000Z')
		expect(toUtc('2027-10-31T02:30', 'Europe/Berlin')?.toISOString()).toBe('2027-10-31T00:30:00.000Z')
	})

	it('gives nothing for a time or a zone that does not exist', () => {
		expect(toUtc('2027-02-30T10:00', 'Europe/Berlin')).toBeUndefined()
		expect(toUtc('2027-13-01T10:00', 'Europe/Berlin')).toBeUndefined()
		expect(toUtc('2027-00-10T10:00', 'Europe/Berlin')).toBeUndefined()
		expect(toUtc('2027-03-01T24:00', 'Europe/Berlin')).toBeUndefined()
		expect(toUtc('2027-03-01 10:00', 'Europe/Berlin')).toBeUndefined()
		expect(toUtc('2027-03-01T10:00', 'Europe/Nowhere')).toBeUndefined()
	})

	it('shows an instant on a zone\'s clock, over midnight too', () => {
		expect(toLocal('2026-12-08T10:01:00Z', 'Europe/Lisbon')).toBe('2026-12-08T10:01')
		expect(toLocal('2026-12-08T23:30:00Z', 'Europe/Berlin')).toBe('2026-12-09T00:30')
		expect(toLocal('2027-07-15T01:30:00Z', 'Asia/Taipei')).toBe('2027-07-15T09:30')
		expect(toLocal(toUtc('2027-10-31T02:30', 'Europe/Berlin')!, 'Europe/Berlin')).toBe('2027-10-31T02:30')
	})
})

describe('toConnections', () => {
	it('reads a recorded answer: the first to arrive first, lines by their sign, times on the local clock', () => {
		const { connections, source, timezone, retrievedAt } = toConnections(lisbon, asked)

		expect(connections).toHaveLength(3)
		expect(connections.map(({ departure, arrival, minutes, waitMinutes, transfers }) => ({
			departure,
			arrival,
			minutes,
			waitMinutes,
			transfers,
		}))).toEqual([
			{
				departure: '2026-12-08T10:01',
				arrival: '2026-12-08T10:41',
				minutes: 40,
				waitMinutes: 1,
				transfers: 2,
			},
			{
				departure: '2026-12-08T10:01',
				arrival: '2026-12-08T10:43',
				minutes: 42,
				waitMinutes: 1,
				transfers: 1,
			},
			{
				departure: '2026-12-08T10:07',
				arrival: '2026-12-08T10:51',
				minutes: 44,
				waitMinutes: 7,
				transfers: 1,
			},
		])
		expect(connections[1]!.legs.map(({ mode, line, from, to }) => [mode, line, from, to])).toEqual([
			['WALK', null, 'the start', 'Rossio'],
			[
				'SUBWAY',
				'Vd',
				'Rossio',
				'Cais do Sodré',
			],
			[
				'WALK',
				null,
				'Cais do Sodré',
				'Cais Sodré',
			],
			[
				'BUS',
				'15E',
				'Cais Sodré',
				'Lg. Princesa',
			],
			[
				'WALK',
				null,
				'Lg. Princesa',
				'the destination',
			],
		])
		expect(connections[1]!.legs[1]).toMatchObject({
			departure: expect.stringMatching(/^2026-12-08T10:\d\d$/),
			arrival: expect.stringMatching(/^2026-12-08T10:\d\d$/),
		})
		expect({ source, timezone, retrievedAt }).toEqual({
			source: expect.stringContaining('Transitous'),
			timezone: 'Europe/Lisbon',
			retrievedAt: asked.retrievedAt,
		})
	})

	it('puts the last to leave first when asked to arrive by a time', () => {
		const { connections } = toConnections(lisbon, {
			...asked,
			asked: new Date('2026-12-08T11:00:00Z'),
			arriveBy: true,
		})

		expect(connections[0]).toMatchObject({
			departure: '2026-12-08T10:07',
			arrival: expect.stringMatching(/10:5[17]$/),
		})
		expect(connections[0]!.waitMinutes).toBe(60 - Number(connections[0]!.arrival.slice(14)))
	})

	it('shows each end on its own clock when the way crosses a zone', () => {
		const [connection] = toConnections({
			itineraries: [
				{
					startTime: '2027-05-01T08:00:00Z',
					endTime: '2027-05-01T11:30:00Z',
					transfers: 0,
					legs: [
						{
							mode: 'REGIONAL_RAIL',
							startTime: '2027-05-01T08:00:00Z',
							endTime: '2027-05-01T11:30:00Z',
							from: { name: 'Porto', tz: 'Europe/Lisbon' },
							to: { name: 'Vigo', tz: 'Europe/Madrid' },
							routeShortName: 'Celta',
						},
					],
				},
			],
		}, {
			...asked,
			asked: new Date('2027-05-01T08:00:00Z'),
		}).connections

		expect(connection).toMatchObject({ departure: '2027-05-01T09:00', arrival: '2027-05-01T13:30', minutes: 210 })
		expect(connection!.legs[0]!.line).toBe('Celta')
	})

	it('calls Seoul\'s bus 402 a bus, though the KTDB feed lists it as a tram, and leaves other trams alone', () => {
		// The leg as Transitous gave it on 2026-12-04, Seoul Station to Gangnam: route_type 0 in the KTDB feed.
		const seoul = {
			itineraries: [
				{
					startTime: '2026-12-08T01:05:00Z',
					endTime: '2026-12-08T01:31:00Z',
					transfers: 0,
					legs: [
						{
							mode: 'TRAM',
							startTime: '2026-12-08T01:05:00Z',
							endTime: '2026-12-08T01:31:00Z',
							from: { name: '서울역버스환승센터', lat: 37.5553, lon: 126.9726 },
							to: { name: '신분당선강남역', lat: 37.4969, lon: 127.0283 },
							displayName: '402',
							routeShortName: '402',
							agencyName: 'KTDB',
						},
					],
				},
			],
		}

		const [leg] = toConnections(seoul, { ...asked, timezone: 'Asia/Seoul' }).connections[0]!.legs

		expect(leg).toMatchObject({
			mode: 'BUS',
			line: '402',
			operator: 'KTDB',
			departure: '2026-12-08T10:05',
		})

		const carris = structuredClone(seoul)
		carris.itineraries[0]!.legs[0]!.agencyName = 'Carris'
		expect(toConnections(carris, { ...asked, timezone: 'Asia/Seoul' }).connections[0]!.legs[0]!.mode).toBe('TRAM')
	})

	it('says there is no data when no itinerary uses public transport', () => {
		const none = (answer: unknown) => {
			try {
				toConnections(answer, asked)
			}
			catch (error) {
				return (error as LookupError).kind
			}
		}

		expect(none({ itineraries: [] })).toBe('unsupported-region')
		expect(none({
			itineraries: [
				{
					startTime: '2026-12-08T10:00:00Z',
					endTime: '2026-12-08T10:20:00Z',
					transfers: 0,
					legs: [
						{
							mode: 'WALK',
							startTime: '2026-12-08T10:00:00Z',
							endTime: '2026-12-08T10:20:00Z',
							from: { name: 'START' },
							to: { name: 'END' },
						},
					],
				},
			],
		})).toBe('unsupported-region')
	})

	it.each([
		['no itineraries', {}],
		[
			'a time that is not one',
			{
				itineraries: [
					{ ...lisbon.itineraries[0], endTime: 'soon' },
				],
			},
		],
		[
			'an itinerary without legs',
			{
				itineraries: [
					{ ...lisbon.itineraries[0], legs: [] },
				],
			},
		],
		[
			'a stop without a name',
			{
				itineraries: [
					{
						...lisbon.itineraries[0],
						legs: [
							{ ...lisbon.itineraries[0]!.legs[0], to: {} },
						],
					},
				],
			},
		],
		['text', 'Bad Gateway'],
	])('refuses a malformed answer: %s', (_, answer) => {
		expect(() => toConnections(answer, asked)).toThrow(expect.objectContaining({ kind: 'upstream-invalid', provider: 'transitous' }))
	})
})

describe('findConnections', () => {
	afterEach(() => {
		vi.unstubAllGlobals()
		vi.unstubAllEnvs()
		vi.useRealTimers()
	})

	const transitous = (body: unknown, status = 200) => {
		const fetchMock = vi.fn(async () => new Response(JSON.stringify(body), { status }))
		vi.stubGlobal('fetch', fetchMock)
		return fetchMock
	}
	const kind = async (search: Parameters<typeof findConnections>[0]) => findConnections(search).then(() => 'answered', (error: unknown) => error instanceof LookupError
		? error.kind
		: `${error}`)

	it('asks in UTC for a local time, says who is asking, and answers the same question from the stored answer', async () => {
		// A day within three weeks, so only that day is asked.
		vi.useFakeTimers({
			toFake: ['Date'],
		})
		vi.setSystemTime(new Date('2027-07-10T12:00:00Z'))
		vi.stubEnv('TRAVEL_CONTACT', 'me@example.org')
		const fetchMock = transitous(lisbon)
		const from = spot()
		const to = spot()
		const search = {
			from,
			to,
			at: '2027-07-15T09:30',
			timezone: 'Europe/Lisbon',
		}

		const first = await findConnections(search)
		const second = await findConnections(search)

		expect(first.connections).toHaveLength(3)
		expect(second).toEqual(first)
		expect(fetchMock).toHaveBeenCalledTimes(1)
		const [url, init] = fetchMock.mock.calls[0] as unknown as [URL, RequestInit]
		expect(`${url.origin}${url.pathname}`).toBe('https://api.transitous.org/api/v5/plan')
		expect(Object.fromEntries(url.searchParams)).toEqual({
			fromPlace: `${from.lat.toFixed(4)},${from.lon.toFixed(4)}`,
			toPlace: `${to.lat.toFixed(4)},${to.lon.toFixed(4)}`,
			time: '2027-07-15T08:30:00.000Z',
		})
		expect(new Headers(init.headers).get('User-Agent')).toBe('travel-helpers (personal; me@example.org)')
	})

	it('names the repository when no contact is set, and passes arriveBy on', async () => {
		vi.stubEnv('TRAVEL_CONTACT', '')
		const fetchMock = transitous(lisbon)

		await findConnections({
			from: spot(),
			to: spot(),
			at: '2026-12-08T11:00',
			arriveBy: true,
			timezone: 'Europe/Lisbon',
		})

		const [url, init] = fetchMock.mock.calls[0] as unknown as [URL, RequestInit]
		expect(url.searchParams.get('arriveBy')).toBe('true')
		expect(new Headers(init.headers).get('User-Agent')).toBe('travel-helpers (personal; https://github.com/LekoArts/travel-helpers)')
	})

	it('looks the zone up from the starting position when none is given', async () => {
		vi.useFakeTimers({
			toFake: ['Date'],
		})
		vi.setSystemTime(new Date('2027-07-10T12:00:00Z'))
		const fetchMock = vi.fn(async (url: URL | string) => new Response(JSON.stringify(String(url).includes('open-meteo')
			? { timezone: 'Asia/Taipei' }
			: lisbon)))
		vi.stubGlobal('fetch', fetchMock)
		const from = { lat: 25 + Math.random(), lon: 121 + Math.random() }

		const { timezone } = await findConnections({
			from,
			to: spot(),
			at: '2027-07-15T09:30',
		})

		expect(timezone).toBe('Asia/Taipei')
		expect(await zoneAt(from)).toBe('Asia/Taipei')
		const urls = fetchMock.mock.calls.map(([url]) => new URL(String(url)))
		expect(urls.map(url => url.hostname)).toEqual(['api.open-meteo.com', 'api.transitous.org'])
		expect(urls[1]!.searchParams.get('time')).toBe('2027-07-15T01:30:00.000Z')
	})

	it('refuses a zone the runtime does not know before storing it', async () => {
		transitous({ timezone: 'Mars/Olympus' })

		await expect(zoneAt({ lat: -40 - Math.random() * 10, lon: 100 + Math.random() * 10 })).rejects.toMatchObject({ kind: 'upstream-invalid' })
	})

	it('says no data for a date outside the timetables, and for no itineraries', async () => {
		transitous({ error: 'Search interval [2027-12-01 10:00, 2027-12-01 12:00] is outside of loaded timetable [2026-12-03, 2027-01-28]' }, 400)
		expect(await kind({
			from: spot(),
			to: spot(),
			at: '2027-12-01T10:00',
			timezone: 'Europe/Lisbon',
		})).toBe('unsupported-region')

		transitous({ itineraries: [] })
		expect(await kind({
			from: spot(),
			to: spot(),
			at: '2026-12-08T10:00',
			timezone: 'Europe/Lisbon',
		})).toBe('unsupported-region')
	})

	it('names a failing provider, a refused request and an unreadable answer for what they are', async () => {
		const search = () => ({
			from: spot(),
			to: spot(),
			at: '2026-12-08T10:00',
			timezone: 'Europe/Lisbon',
		})

		transitous('Bad Gateway', 502)
		expect(await kind(search())).toBe('transient')
		transitous({}, 429)
		expect(await kind(search())).toBe('quota')
		transitous({
			itineraries: [
				{ startTime: 'x' },
			],
		})
		expect(await kind(search())).toBe('upstream-invalid')
	})

	describe('a day weeks ahead', () => {
		// One itinerary leaving at the time asked, taking `minutes`, on one line.
		const takes = (at: string, minutes: number, line: string) => ({
			itineraries: [
				{
					startTime: at,
					endTime: new Date(Date.parse(at) + minutes * 60_000).toISOString(),
					transfers: 0,
					legs: [
						{
							mode: 'TRAM',
							routeShortName: line,
							from: { name: 'Praça da Figueira' },
							to: { name: 'Belém' },
							startTime: at,
							endTime: new Date(Date.parse(at) + minutes * 60_000).toISOString(),
						},
					],
				},
			],
		})
		// Saturday 2026-12-05 is today. The far day is Saturday 2027-02-20, the coming Saturday is 2026-12-12.
		const answers = (far: number, near: number) => vi.fn(async (url: URL | string) => {
			const time = new URL(String(url)).searchParams.get('time')!
			return new Response(JSON.stringify(time.startsWith('2027-02-20')
				? takes(time, far, 'Linha de Sintra')
				: takes(time, near, '15E')))
		})
		const search = () => ({
			from: spot(),
			to: spot(),
			at: '2027-02-20T09:15',
			timezone: 'Europe/Lisbon',
		})

		it('gives the coming week\'s connections, with their date, when the day itself takes much longer', async () => {
			vi.useFakeTimers({
				toFake: ['Date'],
			})
			vi.setSystemTime(new Date('2026-12-05T10:00:00Z'))
			const fetchMock = answers(71, 30)
			vi.stubGlobal('fetch', fetchMock)

			const found = await findConnections(search())

			expect(fetchMock.mock.calls.map(([url]) => new URL(String(url)).searchParams.get('time'))).toEqual([
				'2027-02-20T09:15:00.000Z',
				'2026-12-12T09:15:00.000Z',
			])
			expect(found.timetableOf).toBe('2026-12-12')
			expect(found.connections[0]).toMatchObject({ minutes: 30, departure: '2026-12-12T09:15' })
			expect(found.connections[0]!.legs[0]!.line).toBe('15E')
		})

		it('keeps the day\'s own timetable when it is about as quick, or when the coming week has none', async () => {
			vi.useFakeTimers({
				toFake: ['Date'],
			})
			vi.setSystemTime(new Date('2026-12-05T10:00:00Z'))
			vi.stubGlobal('fetch', answers(44, 30))
			const close = await findConnections(search())
			expect(close.timetableOf).toBeUndefined()
			expect(close.connections[0]!.legs[0]!.line).toBe('Linha de Sintra')

			vi.stubGlobal('fetch', vi.fn(async (url: URL | string) => new URL(String(url)).searchParams.get('time')!.startsWith('2027-02-20')
				? new Response(JSON.stringify(takes('2027-02-20T09:15:00.000Z', 71, 'Linha de Sintra')))
				: new Response('Bad Gateway', { status: 502 })))
			const alone = await findConnections(search())
			expect(alone.timetableOf).toBeUndefined()
			expect(alone.connections[0]!.minutes).toBe(71)
		})

		it('gives this week\'s same weekday, in one more request, for a date no timetable reaches yet', async () => {
			vi.useFakeTimers({
				toFake: ['Date'],
			})
			vi.setSystemTime(new Date('2026-12-05T10:00:00Z'))
			const fetchMock = vi.fn(async (url: URL | string) => {
				const time = new URL(String(url)).searchParams.get('time')!
				return time.startsWith('2028-')
					? new Response(JSON.stringify({ error: 'Search interval [2028-03-13 09:00, 2028-03-13 11:00] is outside of loaded timetable [2026-12-03, 2027-01-28]' }), { status: 400 })
					: new Response(JSON.stringify(takes(time, 30, '15E')))
			})
			vi.stubGlobal('fetch', fetchMock)

			// Monday 2028-03-13; the coming Monday is 2026-12-07.
			const found = await findConnections({
				...search(),
				at: '2028-03-13T09:15',
			})

			expect(fetchMock).toHaveBeenCalledTimes(2)
			expect(found).toMatchObject({ timetableOf: '2026-12-07', notYetPublished: true })
			expect(found.connections[0]!.departure).toBe('2026-12-07T09:15')
		})

		it('says a day gone has passed, not that its timetable is not out yet, and asks no other day', async () => {
			vi.useFakeTimers({
				toFake: ['Date'],
			})
			vi.setSystemTime(new Date('2026-12-05T10:00:00Z'))
			const fetchMock = vi.fn(async () => new Response(JSON.stringify({ error: 'Search interval [2026-11-01 09:00, 2026-11-01 11:00] is outside of loaded timetable [2026-12-03, 2027-01-28]' }), { status: 400 }))
			vi.stubGlobal('fetch', fetchMock)

			const failure = await findConnections({
				...search(),
				at: '2026-11-01T09:15',
			}).catch(error => error)

			expect(fetchMock).toHaveBeenCalledTimes(1)
			expect(failure).toMatchObject({ kind: 'unsupported-region', message: PASSED })
			expect(failure.message).not.toContain('yet')
		})

		it('asks only the day itself within three weeks', async () => {
			vi.useFakeTimers({
				toFake: ['Date'],
			})
			vi.setSystemTime(new Date('2027-02-01T10:00:00Z'))
			const fetchMock = answers(71, 30)
			vi.stubGlobal('fetch', fetchMock)

			const found = await findConnections(search())

			expect(fetchMock).toHaveBeenCalledTimes(1)
			expect(found.timetableOf).toBeUndefined()
		})

		it('says in a plan\'s way there which date the times are from', async () => {
			vi.useFakeTimers({
				toFake: ['Date'],
			})
			vi.setSystemTime(new Date('2026-12-05T10:00:00Z'))
			vi.stubGlobal('fetch', vi.fn(async (url: URL | string) => {
				const asked = String(url)
				if (asked.includes('open-meteo'))
					return new Response(JSON.stringify({ timezone: 'Europe/Lisbon' }))
				return answers(71, 30)(url)
			}))

			expect(await connectionFor({
				from: spot(),
				to: spot(),
				at: '2027-02-20T09:15',
			})).toEqual({
				minutes: 30,
				via: '09:15 to 09:45 on 15E, as on 2026-12-12: the day\'s own timetable looked incomplete',
			})
		})
	})

	it('asks nothing for a time that is not one', async () => {
		const fetchMock = transitous(lisbon)

		await expect(findConnections({
			from: spot(),
			to: spot(),
			at: 'tomorrow',
			timezone: 'Europe/Lisbon',
		})).rejects.toThrow('"tomorrow" is not a date and time')
		expect(fetchMock).not.toHaveBeenCalled()
	})
})

describe('stationNear', () => {
	afterEach(() => vi.unstubAllGlobals())
	// The shape of api.transitous.org/api/v1/map/stops, read live on 2026-12-04 around Lisbon's airport.
	const airfield = { lat: 38.7813, lon: -9.1359 }
	const stops = [
		{
			name: 'Aeroporto (Chegadas)',
			lat: 38.7700,
			lon: -9.1290,
			modes: ['BUS'],
		},
		{
			name: 'Aeroporto',
			lat: 38.7686,
			lon: -9.1284,
			modes: ['SUBWAY'],
		},
		{
			name: 'Encarnação',
			lat: 38.7752,
			lon: -9.1152,
			modes: ['SUBWAY'],
		},
		{
			name: 'Tram that is a bus',
			lat: 38.7810,
			lon: -9.1350,
			modes: ['TRAM'],
		},
		{ name: 'No modes', lat: 38.7812, lon: -9.1358 },
		{
			name: 'Oriente',
			lat: 38.7678,
			lon: -9.0990,
			modes: ['REGIONAL_RAIL', 'SUBWAY'],
		},
	]

	it('takes the nearest stop where trains or a metro call, and no bus stop or tram stop before it', () => {
		expect(toStation(stops, airfield)).toEqual({
			name: 'Aeroporto',
			lat: 38.7686,
			lon: -9.1284,
			km: 1.6,
		})
	})

	it('takes no station further than three kilometres, and none where only buses stop', () => {
		expect(toStation([stops[0], stops[5]], airfield)).toBeUndefined()
		expect(toStation([], airfield)).toBeUndefined()
	})

	it('refuses a list it cannot read', () => {
		expect(() => toStation({ stops }, airfield)).toThrow(LookupError)
		expect(() => toStation([
			{ name: 'Nowhere', lat: 'north', lon: 0 },
		], airfield)).toThrow(LookupError)
	})

	it('asks for the stops of the square around a point once, with the contact, and keeps the one station', async () => {
		const fetch = vi.fn(async (_url: URL, _init?: RequestInit) => new Response(JSON.stringify(stops)))
		vi.stubGlobal('fetch', fetch)
		const point = spot()

		const first = await stationNear(point)
		expect(await stationNear(point)).toEqual(first)

		expect(fetch).toHaveBeenCalledTimes(1)
		const [url, init] = fetch.mock.calls[0]!
		expect(url.pathname).toBe('/api/v1/map/stops')
		const [south, west] = url.searchParams.get('min')!.split(',').map(Number)
		const [north, east] = url.searchParams.get('max')!.split(',').map(Number)
		expect(south! < point.lat && point.lat < north! && west! < point.lon && point.lon < east!).toBe(true)
		expect((north! - south!) * 111).toBeCloseTo(6, 0)
		expect(new Headers(init!.headers).get('User-Agent')).toContain('travel-helpers')
	})

	it('has no station where the list is empty, and fails where the provider does', async () => {
		vi.stubGlobal('fetch', vi.fn(async () => new Response('[]')))
		expect(await stationNear(spot())).toBeUndefined()
		vi.stubGlobal('fetch', vi.fn(async () => new Response('Bad Gateway', { status: 502 })))
		await expect(stationNear(spot())).rejects.toBeInstanceOf(LookupError)
	})
})

describe('connectionFor', () => {
	afterEach(() => vi.unstubAllGlobals())

	it('counts from the time asked until getting there, the wait included, and names the lines', async () => {
		// One answer serves both requests: the zone of the start, then the connections.
		vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ ...lisbon, timezone: 'Europe/Lisbon' }))))

		// Asked for 10:00 local, which is 10:00 UTC in Lisbon in December. The first to arrive leaves 10:01 and arrives 10:41.
		expect(await connectionFor({
			from: spot(),
			to: spot(),
			at: '2026-12-08T10:00',
		})).toEqual({
			minutes: 41,
			via: '10:01 to 10:41 on Vd, then 728, then 15E',
		})
	})
})
