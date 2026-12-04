import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { placeDetailsTool } from '../../../mastra/tools/place-details-tool'
import { DAILY_LIMITS, QuotaReached } from '../../cache'
import { database } from '../../db'
import { openAt } from '../hours'
import { asOpeningHours, googleHours, MONTHLY_CAP, placeDetails } from '../place-details'

vi.mock('../../db', async () => {
	const { createClient } = await import('@libsql/client')
	return {
		database: createClient({ url: ':memory:' }),
	}
})

/** Google's documented answer to a Text Search (New) with this field mask. Not read live: no key. */
const ramiro = {
	places: [
		{
			id: 'ChIJramiro',
			displayName: { text: 'Cervejaria Ramiro', languageCode: 'pt' },
			rating: 4.5,
			userRatingCount: 31204,
			regularOpeningHours: {
				openNow: true,
				periods: [],
				weekdayDescriptions: ['Monday: Closed', 'Tuesday: 12:00 PM – 12:30 AM'],
			},
			websiteUri: 'https://www.cervejariaramiro.com/',
			googleMapsUri: 'https://maps.google.com/?cid=1',
		},
	],
}
const PROVIDERS = ['google-place-ids', 'google-place-details', 'google-places'] as const
const limits = PROVIDERS.map(provider => DAILY_LIMITS[provider]!)
/** What is kept of Google's answers about a place. The id of a place may be kept, and is not counted here. */
const stored = async () => (await database.execute('SELECT count(*) AS n FROM lookup_cache WHERE provider IN (\'google-place-details\', \'google-places\')')).rows[0]!.n
function monthFull(provider: string) {
	return database.execute({
		sql: 'INSERT INTO provider_calls (provider, day, calls) VALUES (?, ?, ?) ON CONFLICT (provider, day) DO UPDATE SET calls = excluded.calls',
		args: [
			provider,
			new Date().toISOString().slice(0, 7),
			MONTHLY_CAP,
		],
	})
}

type Fetched = ReturnType<typeof vi.fn<(url: string, init: RequestInit) => Promise<Response>>>
const mask = (init: RequestInit) => new Headers(init.headers).get('X-Goog-FieldMask')
/** The three requests the lookup knows: a search for the id alone, the details of an id, a search with details. */
function kind([url, init]: [string, RequestInit]) {
	return !url.endsWith(':searchText')
		? 'details'
		: mask(init) === 'places.id'
			? 'id'
			: 'search'
}
const count = (fetched: Fetched, which: 'id' | 'details' | 'search') => fetched.mock.calls.filter(call => kind(call) === which).length
/**
 * Google, answering all three requests from one search answer: its ids to
 * the search for an id, its first place to the details of an id, all of it
 * to a search with details. `gone` answers the details of an id with 404,
 * `detailsStatus` with a status of its own.
 */
function google(body: unknown, status = 200, { gone = false, detailsStatus = status } = {}): Fetched {
	const places = (body as { places?: unknown }).places
	const fetched: Fetched = vi.fn(async (url, init) => {
		const which = kind([url, init])
		if (which === 'details' && gone)
			return new Response('{}', { status: 404 })
		const answer = !Array.isArray(places)
			? body
			: which === 'id'
				? {
						places: places.map(({ id }: { id?: string }) => ({ id })),
					}
				: which === 'details'
					? places[0]
					: body
		return new Response(JSON.stringify(answer), {
			status: which === 'details'
				? detailsStatus
				: status,
		})
	})
	vi.stubGlobal('fetch', fetched)
	return fetched
}

describe('placeDetails', () => {
	let fetched: Fetched
	const answers = (body: unknown, status = 200, options?: { gone?: boolean, detailsStatus?: number }) => {
		fetched = google(body, status, options)
	}

	beforeEach(async () => {
		// Each test starts with a month that has requests left. The table is there after the first lookup.
		await database.execute('DELETE FROM provider_calls WHERE provider LIKE \'google-%\' AND length(day) = 7').catch(() => {})
		fetched = google({})
		vi.stubEnv('GOOGLE_MAPS_API_KEY', 'test-key')
		// Each test starts with a day that has requests left.
		for (const provider of PROVIDERS)
			DAILY_LIMITS[provider] = 1000
	})
	afterEach(() => {
		vi.unstubAllGlobals()
		vi.unstubAllEnvs()
		PROVIDERS.forEach((provider, i) => DAILY_LIMITS[provider] = limits[i]!)
	})

	it('reads the rating with its count, the hours and the links, and says where they are from', async () => {
		vi.useFakeTimers({
			now: new Date('2026-12-04T09:00:00Z'),
			toFake: ['Date'],
		})
		answers(ramiro)

		expect(await placeDetails({
			name: 'Cervejaria Ramiro, Lisbon',
			near: { lat: 38.7203, lon: -9.1357 },
		})).toEqual({
			id: 'ChIJramiro',
			name: 'Cervejaria Ramiro',
			rating: 4.5,
			ratings: 31204,
			hours: ['Monday: Closed', 'Tuesday: 12:00 PM – 12:30 AM'],
			website: 'https://www.cervejariaramiro.com/',
			mapsUrl: 'https://maps.google.com/?cid=1',
			source: 'Google Places',
			retrievedAt: '2026-12-04T09:00:00.000Z',
		})
		vi.useRealTimers()

		// First the search that is free: it asks for the id and nothing else.
		expect(fetched).toHaveBeenCalledTimes(2)
		const [url, init] = fetched.mock.calls[0]!
		expect(url).toBe('https://places.googleapis.com/v1/places:searchText')
		expect(new Headers(init.headers).get('X-Goog-Api-Key')).toBe('test-key')
		expect(mask(init)).toBe('places.id')
		// Then the details of that id.
		const [detailsUrl, detailsInit] = fetched.mock.calls[1]!
		expect(detailsUrl).toBe('https://places.googleapis.com/v1/places/ChIJramiro')
		expect(detailsInit.method).toBeUndefined()
		expect(new Headers(detailsInit.headers).get('X-Goog-Api-Key')).toBe('test-key')
		expect(mask(detailsInit)).toBe('id,displayName,rating,userRatingCount,regularOpeningHours,websiteUri,googleMapsUri,location')
		expect(JSON.parse(String(init.body))).toEqual({
			textQuery: 'Cervejaria Ramiro, Lisbon',
			pageSize: 1,
			locationBias: {
				circle: {
					center: { latitude: 38.7203, longitude: -9.1357 },
					radius: 500,
				},
			},
		})
	})

	it('leaves a rating out when Google has none, instead of a zero', async () => {
		answers({
			places: [
				{
					id: 'x',
					displayName: { text: 'New Place' },
				},
			],
		})

		const found = await placeDetails({ name: 'New Place, Lisbon' })

		expect(found).not.toHaveProperty('rating')
		expect(found).not.toHaveProperty('ratings')
		expect(found).not.toHaveProperty('hours')
	})

	it('finds nothing when Google answers with no place', async () => {
		answers({})

		expect(await placeDetails({ name: 'Nowhere at all' })).toBeUndefined()
		// The search for an id is free. Nothing that is billed was asked.
		expect(count(fetched, 'id')).toBe(1)
		expect(fetched).toHaveBeenCalledTimes(1)
	})

	it('keeps the id of a place, so the free search is sent once', async () => {
		answers(ramiro)

		await placeDetails({ name: 'Asked twice, Lisbon' })
		await placeDetails({ name: 'Asked twice, Lisbon' })

		expect(count(fetched, 'id')).toBe(1)
		expect(count(fetched, 'details')).toBe(2)
		expect(count(fetched, 'search')).toBe(0)
	})

	it('spends the other allowance when the month of details by id is used up', async () => {
		answers(ramiro)
		await monthFull('google-place-details')

		expect(await placeDetails({ name: 'Overflow, Lisbon' })).toMatchObject({ id: 'ChIJramiro', rating: 4.5 })

		expect(count(fetched, 'details')).toBe(0)
		expect(count(fetched, 'search')).toBe(1)
		expect(mask(fetched.mock.calls.find(call => kind(call) === 'search')![1])).toBe('places.id,places.displayName,places.rating,places.userRatingCount,places.regularOpeningHours,places.websiteUri,places.googleMapsUri,places.location')
	})

	it('searches again when Google no longer knows the id it gave', async () => {
		answers(ramiro, 200, { gone: true })

		expect(await placeDetails({ name: 'Moved, Lisbon' })).toMatchObject({ name: 'Cervejaria Ramiro' })

		expect(count(fetched, 'details')).toBe(1)
		expect(count(fetched, 'search')).toBe(1)
	})

	it('does not take a failure for a used-up allowance: it is passed on, and the other allowance is left alone', async () => {
		answers(ramiro, 500)

		await expect(placeDetails({ name: 'Down, Lisbon' })).rejects.toMatchObject({ kind: 'transient' })

		expect(count(fetched, 'search')).toBe(0)
	})

	it('is not set up without a key, and sends no request', async () => {
		vi.stubEnv('GOOGLE_MAPS_API_KEY', '')

		await expect(placeDetails({ name: 'Cervejaria Ramiro, Lisbon' })).rejects.toMatchObject({ kind: 'not-configured', provider: 'google-places' })
		expect(await placeDetailsTool.execute!({ name: 'Cervejaria Ramiro, Lisbon' }, {} as never)).toEqual({
			status: 'error',
			errorMessage: 'The place ratings lookup is not set up.',
		})

		expect(fetched).not.toHaveBeenCalled()
	})

	it.each([500, 403])('spends one request and no second allowance when the details of an id fail with %i', async (detailsStatus) => {
		answers(ramiro, 200, { detailsStatus })
		const spentOn = async (provider: string) => Number((await database.execute({
			sql: 'SELECT coalesce(sum(calls), 0) AS n FROM provider_calls WHERE provider = ? AND length(day) = 7',
			args: [provider],
		})).rows[0]!.n)

		await expect(placeDetails({ name: `Details down ${detailsStatus}, Lisbon` })).rejects.toThrow('Google Places request failed')

		expect(count(fetched, 'details')).toBe(1)
		expect(count(fetched, 'search')).toBe(0)
		expect(await spentOn('google-place-details')).toBe(1)
		expect(await spentOn('google-places')).toBe(0)
	})

	it('stores nothing: the same question is a new request, and nothing is in the store', async () => {
		answers(ramiro)

		await placeDetails({ name: 'Stored nowhere, Lisbon' })
		await placeDetails({ name: 'Stored nowhere, Lisbon' })

		expect(count(fetched, 'details')).toBe(2)
		expect(await stored()).toBe(0)
	})

	it('keeps the place\'s id and nothing else Google said: no name, rating, count, hours or link', async () => {
		answers(ramiro)

		await placeDetails({ name: 'Only the id, Lisbon' })

		const rows = (await database.execute('SELECT provider, data FROM lookup_cache WHERE provider LIKE \'google-%\'')).rows
		const kept = rows.map(row => String(row.data)).join('\n')
		expect(rows.map(row => row.provider)).toContain('google-place-ids')
		expect(rows.every(row => row.provider === 'google-place-ids')).toBe(true)
		expect(kept).toContain('ChIJramiro')
		for (const told of [
			'Cervejaria Ramiro',
			'4.5',
			'31204',
			'Monday',
			'cervejariaramiro.com',
			'maps.google.com',
		])
			expect(kept).not.toContain(told)
	})

	it('sends no request past the day\'s limits, and has no stored answer to fall back on', async () => {
		answers(ramiro)
		const spent = Number((await database.execute('SELECT coalesce(max(calls), 0) AS n FROM provider_calls WHERE provider = \'google-place-details\' AND length(day) = 10')).rows[0]!.n)
		DAILY_LIMITS['google-place-details'] = spent + 1
		DAILY_LIMITS['google-places'] = 0

		await placeDetails({ name: 'Last one today, Lisbon' })
		const refused = await placeDetails({ name: 'Last one today, Lisbon' }).catch((error: unknown) => error)

		expect(refused).toBeInstanceOf(QuotaReached)
		expect(refused).toMatchObject({ kind: 'quota', period: 'day' })
		expect(count(fetched, 'details')).toBe(1)
		expect(count(fetched, 'search')).toBe(0)
		expect(await placeDetailsTool.execute!({ name: 'Last one today, Lisbon' }, {} as never)).toEqual({
			status: 'error',
			errorMessage: 'Today\'s limit for place ratings lookups is used up.',
		})
	})

	it('sends no billed request once both months are used up', async () => {
		answers(ramiro)
		await monthFull('google-place-details')
		await monthFull('google-places')

		await expect(placeDetails({ name: 'One too many, Lisbon' })).rejects.toMatchObject({ kind: 'quota', period: 'month' })
		expect(count(fetched, 'details')).toBe(0)
		expect(count(fetched, 'search')).toBe(0)
	})

	it.each([
		[
			'a rating above five',
			{
				places: [
					{
						id: 'x',
						displayName: { text: 'X' },
						rating: 11,
					},
				],
			},
		],
		[
			'a place without an id',
			{
				places: [
					{
						displayName: { text: 'X' },
					},
				],
			},
		],
		[
			'a list that is not one',
			{ places: 'none' },
		],
	])('refuses a malformed answer: %s', async (_, body) => {
		answers(body)

		await expect(placeDetails({ name: `Malformed ${_}` })).rejects.toMatchObject({ kind: 'upstream-invalid' })
	})

	it('names a refused key as a failure, not as nothing found', async () => {
		answers({
			error: { status: 'PERMISSION_DENIED' },
		}, 403)

		await expect(placeDetails({ name: 'Refused, Lisbon' })).rejects.toThrow('Google Places request failed (403)')
	})
})

describe('opening periods from Google as checkable hours', () => {
	const at = (day: number, hour: number, minute = 0) => ({ day, hour, minute })
	// 2027-03-15 is a Monday.
	const on = (day: string, from: string, until: string) => ({ from: `${day}T${from}`, until: `${day}T${until}` })

	it('writes one rule per day, Monday first, with a lunch break as two spans', () => {
		const hours = asOpeningHours([
			{
				open: at(0, 10),
				close: at(0, 14),
			},
			{
				open: at(2, 14, 30),
				close: at(2, 18),
			},
			{
				open: at(2, 10),
				close: at(2, 12, 30),
			},
		])

		expect(hours).toBe('Tu 10:00-12:30,14:30-18:00; Su 10:00-14:00')
		expect(openAt(hours!, on('2027-03-16', '10:30', '12:00'))).toBe('open')
		expect(openAt(hours!, on('2027-03-16', '12:45', '14:00'))).toBe('closed')
		expect(openAt(hours!, on('2027-03-16', '15:00', '17:00'))).toBe('open')
		// A day Google lists no period for is a closed day.
		expect(openAt(hours!, on('2027-03-15', '11:00', '12:00'))).toBe('closed')
	})

	it('keeps a night with the day it opens on, and midnight as the end of that day', () => {
		const late = asOpeningHours([
			{
				open: at(5, 22),
				close: at(6, 2),
			},
		])
		expect(late).toBe('Fr 22:00-02:00')
		expect(openAt(late!, on('2027-03-19', '22:30', '23:30'))).toBe('open')
		expect(openAt(late!, on('2027-03-20', '00:30', '01:30'))).toBe('open')
		expect(openAt(late!, on('2027-03-20', '22:30', '23:30'))).toBe('closed')

		expect(asOpeningHours([
			{
				open: at(6, 8),
				close: at(0, 0),
			},
		])).toBe('Sa 08:00-24:00')
	})

	it('reads one period without an end as always open', () => {
		expect(asOpeningHours([
			{
				open: at(0, 0),
			},
		])).toBe('24/7')
	})

	it('says nothing rather than guess: no periods, an open end among others, more than a day', () => {
		expect(asOpeningHours(undefined)).toBeUndefined()
		expect(asOpeningHours([])).toBeUndefined()
		expect(asOpeningHours([
			{
				open: at(1, 9),
			},
			{
				open: at(2, 9),
				close: at(2, 17),
			},
		])).toBeUndefined()
		expect(asOpeningHours([
			{
				open: at(1, 9),
				close: at(3, 9),
			},
		])).toBeUndefined()
		expect(asOpeningHours([
			{
				open: at(1, 9),
				close: at(2, 10),
			},
		])).toBeUndefined()
		// Closing on the opening day before it opens would be a week less an hour.
		expect(asOpeningHours([
			{
				open: at(1, 9),
				close: at(1, 8),
			},
		])).toBeUndefined()
		expect(asOpeningHours([
			{
				open: at(1, 9),
				close: at(1, 9),
			},
		])).toBeUndefined()
	})
})

describe('googleHours', () => {
	const museum = {
		places: [
			{
				id: 'ChIJmuseum',
				displayName: { text: 'Museu' },
				location: { latitude: 38.7, longitude: -9.1 },
				regularOpeningHours: {
					periods: [
						{
							open: { day: 2, hour: 10, minute: 0 },
							close: { day: 2, hour: 18, minute: 0 },
						},
					],
				},
			},
		],
	}

	beforeEach(async () => {
		await database.execute('DELETE FROM provider_calls WHERE provider LIKE \'google-%\'').catch(() => {})
		vi.stubEnv('GOOGLE_MAPS_API_KEY', 'test-key')
	})
	afterEach(() => {
		vi.unstubAllGlobals()
		vi.unstubAllEnvs()
	})

	it('asks once for a stop that a plan checks twice, asks again later, and stores nothing', async () => {
		const fetched = google(museum)
		const stop = { name: 'Museu', lat: 38.7001, lon: -9.1001 }
		const start = Date.parse('2027-03-01T10:00:00Z')

		expect(await googleHours(stop, start)).toBe('Tu 10:00-18:00')
		expect(await googleHours(stop, start + 14 * 60 * 1000)).toBe('Tu 10:00-18:00')
		expect(count(fetched, 'details')).toBe(1)

		expect(await googleHours(stop, start + 16 * 60 * 1000)).toBe('Tu 10:00-18:00')
		expect(count(fetched, 'details')).toBe(2)
		expect(count(fetched, 'id')).toBe(1)
		expect(await stored()).toBe(0)
	})

	it('takes hours only from a place Google puts within reach of the stop', async () => {
		google(museum)
		// About 250 m north of Google's place, then about 400 m.
		expect(await googleHours({ name: 'Museu', lat: 38.70225, lon: -9.1 }, 1)).toBe('Tu 10:00-18:00')
		expect(await googleHours({ name: 'Museu', lat: 38.7036, lon: -9.1 }, 1)).toBeUndefined()
	})

	it('takes no hours from another place next door: the museum\'s café is not the museum', async () => {
		google({
			places: [
				{
					...museum.places[0]!,
					displayName: { text: 'Café do Museu Nacional' },
				},
			],
		})

		expect(await googleHours({ name: 'Museu Nacional do Azulejo', lat: 38.7004, lon: -9.1 }, 1)).toBeUndefined()
	})

	it('takes no hours from a place whose longer name holds the stop\'s whole name', async () => {
		google({
			places: [
				{
					...museum.places[0]!,
					displayName: { text: 'Café do Museu Nacional do Azulejo' },
				},
			],
		})

		expect(await googleHours({ name: 'Museu Nacional do Azulejo', lat: 38.7006, lon: -9.1 }, 1)).toBeUndefined()
	})

	it('takes a name that differs only in accents, case and punctuation', async () => {
		google({
			places: [
				{
					...museum.places[0]!,
					displayName: { text: 'MUSEU NACIONAL DO AZULEJO.' },
				},
			],
		})

		expect(await googleHours({ name: 'Museu Nacional do Azulejo', lat: 38.7007, lon: -9.1 }, 1)).toBe('Tu 10:00-18:00')
	})

	it('knows a stop written with its local name in brackets, by either name', async () => {
		google({
			places: [
				{
					...museum.places[0]!,
					displayName: { text: 'Praça Dom Pedro IV' },
				},
			],
		})

		expect(await googleHours({ name: 'Dom Pedro IV Square (Praça Dom Pedro IV)', lat: 38.7005, lon: -9.1 }, 1)).toBe('Tu 10:00-18:00')
	})

	it('takes no hours from a place Google gives no position for', async () => {
		const [place] = museum.places
		google({
			places: [
				{ id: place!.id, displayName: place!.displayName, regularOpeningHours: place!.regularOpeningHours },
			],
		})

		expect(await googleHours({ name: 'Museu', lat: 38.7003, lon: -9.1 }, 1)).toBeUndefined()
	})

	it('remembers that Google had no hours, too', async () => {
		const fetched = google({})
		const stop = { name: 'Nowhere', lat: 38.7002, lon: -9.1002 }

		expect(await googleHours(stop, 1)).toBeUndefined()
		expect(await googleHours(stop, 2)).toBeUndefined()
		expect(fetched).toHaveBeenCalledTimes(1)
	})
})
