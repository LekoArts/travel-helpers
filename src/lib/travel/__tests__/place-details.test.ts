import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { placeDetailsTool } from '../../../mastra/tools/place-details-tool'
import { DAILY_LIMITS, QuotaReached } from '../../cache'
import { database } from '../../db'
import { MONTHLY_CAP, placeDetails } from '../place-details'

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
const limit = DAILY_LIMITS['google-places']
const stored = async () => (await database.execute('SELECT count(*) AS n FROM lookup_cache WHERE provider = \'google-places\'')).rows[0]!.n

describe('placeDetails', () => {
	let fetched: ReturnType<typeof vi.fn<(url: string, init: RequestInit) => Promise<Response>>>
	const answers = (body: unknown, status = 200) => fetched.mockImplementation(async () => new Response(JSON.stringify(body), { status }))

	beforeEach(async () => {
		// Each test starts with a month that has requests left. The table is there after the first lookup.
		await database.execute('DELETE FROM provider_calls WHERE provider = \'google-places\' AND length(day) = 7').catch(() => {})
		fetched = vi.fn()
		vi.stubGlobal('fetch', fetched)
		vi.stubEnv('GOOGLE_MAPS_API_KEY', 'test-key')
		// Each test starts with a day that has requests left.
		DAILY_LIMITS['google-places'] = 1000
	})
	afterEach(() => {
		vi.unstubAllGlobals()
		vi.unstubAllEnvs()
		DAILY_LIMITS['google-places'] = limit!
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

		const [url, init] = fetched.mock.calls[0]!
		expect(url).toBe('https://places.googleapis.com/v1/places:searchText')
		const headers = new Headers(init.headers)
		expect(headers.get('X-Goog-Api-Key')).toBe('test-key')
		expect(headers.get('X-Goog-FieldMask')).toBe('places.id,places.displayName,places.rating,places.userRatingCount,places.regularOpeningHours,places.websiteUri,places.googleMapsUri')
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

	it('stores nothing: the same question is a new request, and nothing is in the store', async () => {
		answers(ramiro)

		await placeDetails({ name: 'Stored nowhere, Lisbon' })
		await placeDetails({ name: 'Stored nowhere, Lisbon' })

		expect(fetched).toHaveBeenCalledTimes(2)
		expect(await stored()).toBe(0)
	})

	it('sends no request past the day\'s limit, and has no stored answer to fall back on', async () => {
		answers(ramiro)
		const spent = Number((await database.execute('SELECT coalesce(max(calls), 0) AS n FROM provider_calls WHERE provider = \'google-places\' AND length(day) = 10')).rows[0]!.n)
		DAILY_LIMITS['google-places'] = spent + 1

		await placeDetails({ name: 'Last one today, Lisbon' })
		const refused = await placeDetails({ name: 'Last one today, Lisbon' }).catch((error: unknown) => error)

		expect(refused).toBeInstanceOf(QuotaReached)
		expect(refused).toMatchObject({ kind: 'quota', period: 'day' })
		expect(fetched).toHaveBeenCalledTimes(1)
		expect(await placeDetailsTool.execute!({ name: 'Last one today, Lisbon' }, {} as never)).toEqual({
			status: 'error',
			errorMessage: 'Today\'s limit for place ratings lookups is used up.',
		})
	})

	it('sends no request past the month\'s limit', async () => {
		answers(ramiro)
		// The month's count of this test's own month, filled to the cap.
		await database.execute({
			sql: 'INSERT INTO provider_calls (provider, day, calls) VALUES (\'google-places\', ?, ?) ON CONFLICT (provider, day) DO UPDATE SET calls = excluded.calls',
			args: [
				new Date().toISOString().slice(0, 7),
				MONTHLY_CAP,
			],
		})

		await expect(placeDetails({ name: 'One too many, Lisbon' })).rejects.toMatchObject({ kind: 'quota', period: 'month' })
		expect(fetched).not.toHaveBeenCalled()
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
