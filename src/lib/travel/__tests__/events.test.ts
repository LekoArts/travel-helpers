import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { searchEventsTool } from '../../../mastra/tools/search-events-tool'
import { database } from '../../db'
import { eventsSchema, findEvents, toEvents } from '../events'

vi.mock('../../db', async () => {
	const { createClient } = await import('@libsql/client')
	return {
		database: createClient({ url: ':memory:' }),
	}
})

/** Ticketmaster's documented answer to a Discovery event search. Not read live: no key. */
const munich = {
	_embedded: {
		events: [
			{
				name: 'Noah Kahan',
				type: 'event',
				id: 'Z698xZC2Z17',
				url: 'https://www.ticketmaster.de/event/noah-kahan-tickets/1',
				dates: {
					start: { localDate: '2026-12-04', localTime: '20:00:00', dateTime: '2026-12-04T19:00:00Z' },
					timezone: 'Europe/Berlin',
					status: { code: 'onsale' },
				},
				classifications: [
					{
						primary: true,
						segment: { id: 'KZFzniwnSyZfZ7v7nJ', name: 'Music' },
						genre: { id: 'KnvZfZ7vAev', name: 'Folk' },
					},
				],
				priceRanges: [
					{
						type: 'standard',
						currency: 'EUR',
						min: 91.2,
						max: 114.2,
					},
				],
				_embedded: {
					venues: [
						{
							name: 'Olympiahalle',
							city: { name: 'München' },
							country: { countryCode: 'DE' },
						},
					],
				},
			},
			{
				name: 'FC Bayern Basketball',
				url: 'https://www.ticketmaster.de/event/2',
				dates: {
					start: { localDate: '2026-12-03', localTime: '19:30:00' },
				},
				classifications: [
					{
						segment: { name: 'Sports' },
						genre: { name: 'Undefined' },
					},
				],
			},
		],
	},
	page: {
		size: 100,
		totalElements: 2,
		totalPages: 1,
		number: 0,
	},
}
const search = {
	lat: 48.1372,
	lon: 11.5755,
	radiusKm: 30,
	from: '2026-12-03',
	until: '2026-12-06',
}

describe('toEvents', () => {
	const days = { from: '2026-12-03', until: '2026-12-06' }

	it('reads name, day and time at the venue, venue, kind, price range, status and page, earliest first', () => {
		expect(toEvents(eventsSchema.parse(munich), days)).toEqual([
			{
				name: 'FC Bayern Basketball',
				date: '2026-12-03',
				time: '19:30',
				kind: 'Sports',
				url: 'https://www.ticketmaster.de/event/2',
			},
			{
				name: 'Noah Kahan',
				date: '2026-12-04',
				time: '20:00',
				venue: 'Olympiahalle',
				city: 'München',
				kind: 'Music, Folk',
				price: { min: 91.2, max: 114.2, currency: 'EUR' },
				status: 'onsale',
				url: 'https://www.ticketmaster.de/event/noah-kahan-tickets/1',
			},
		])
	})

	it('leaves out an event on a day that was not asked for', () => {
		expect(toEvents(eventsSchema.parse(munich), { from: '2026-12-04', until: '2026-12-04' }).map(event => event.name)).toEqual(['Noah Kahan'])
	})

	it('leaves out an event without a day, a name or a page, and keeps the others', () => {
		const answer = eventsSchema.parse({
			_embedded: {
				events: [
					{
						name: 'Date to be announced',
						url: 'https://example.com/a',
						dates: {
							start: { dateTBA: true },
						},
					},
					{
						url: 'https://example.com/b',
						dates: {
							start: { localDate: '2026-12-04' },
						},
					},
					{
						name: 'No page',
						dates: {
							start: { localDate: '2026-12-04' },
						},
					},
					'not an event',
					{
						name: 'Kept',
						url: 'https://example.com/c',
						dates: {
							start: { localDate: '2026-12-05' },
						},
					},
				],
			},
			page: { totalElements: 5 },
		})

		expect(toEvents(answer, days)).toEqual([
			{ name: 'Kept', date: '2026-12-05', url: 'https://example.com/c' },
		])
	})

	it('drops a price range or a time that is not in shape, and keeps the event', () => {
		const answer = eventsSchema.parse({
			_embedded: {
				events: [
					{
						name: 'Odd',
						url: 'https://example.com/odd',
						dates: {
							start: { localDate: '2026-12-05', localTime: 'evening' },
							status: 'onsale',
						},
						priceRanges: [
							{ currency: 'EUR', min: 'cheap' },
						],
						_embedded: { venues: 'somewhere' },
					},
				],
			},
			page: { totalElements: 1 },
		})

		expect(toEvents(answer, days)).toEqual([
			{ name: 'Odd', date: '2026-12-05', url: 'https://example.com/odd' },
		])
	})

	it('reads an answer with nothing found as no events', () => {
		expect(toEvents(eventsSchema.parse({
			page: { totalElements: 0 },
		}), days)).toEqual([])
	})
})

describe('findEvents', () => {
	let fetched: ReturnType<typeof vi.fn<(url: URL) => Promise<Response>>>
	const answers = (body: unknown, status = 200) => fetched.mockImplementation(async () => new Response(JSON.stringify(body), { status }))

	beforeEach(() => {
		fetched = vi.fn()
		vi.stubGlobal('fetch', fetched)
		vi.stubEnv('TICKETMASTER_API_KEY', 'test-key')
	})
	afterEach(() => {
		vi.unstubAllGlobals()
		vi.unstubAllEnvs()
	})

	it('asks around the point for the days with a day to spare on each side, and says where the answer is from', async () => {
		answers(munich)

		const found = await findEvents({ ...search, keyword: ' Kahan ' })

		expect(found.source).toBe('Ticketmaster')
		expect(found.events.map(event => event.name)).toEqual(['FC Bayern Basketball', 'Noah Kahan'])
		const url = fetched.mock.calls[0]![0]
		expect(`${url.origin}${url.pathname}`).toBe('https://app.ticketmaster.com/discovery/v2/events.json')
		expect(Object.fromEntries(url.searchParams)).toEqual({
			latlong: '48.14,11.58',
			radius: '30',
			unit: 'km',
			startDateTime: '2026-12-02T12:00:00Z',
			endDateTime: '2026-12-07T12:00:00Z',
			keyword: 'kahan',
			size: '100',
			sort: 'date,asc',
			apikey: 'test-key',
		})
	})

	it('answers the same question from the stored answer, which does not hold the key', async () => {
		answers(munich)

		await findEvents({ ...search, radiusKm: 31 })
		await findEvents({ ...search, radiusKm: 31 })

		expect(fetched).toHaveBeenCalledTimes(1)
		const { rows } = await database.execute('SELECT key, data FROM lookup_cache WHERE provider = \'ticketmaster\'')
		expect(rows.length).toBeGreaterThan(0)
		expect(JSON.stringify(rows)).not.toContain('test-key')
	})

	it('is not set up without a key, and sends no request, not even for the place', async () => {
		vi.stubEnv('TICKETMASTER_API_KEY', '')

		await expect(findEvents(search)).rejects.toMatchObject({ kind: 'not-configured', provider: 'ticketmaster' })
		expect(await searchEventsTool.execute!({
			location: 'Munich, Germany',
			from: '2026-12-03',
			until: '2026-12-06',
			radiusKm: 30,
		}, {} as never)).toEqual({
			status: 'error',
			errorMessage: 'The events lookup is not set up.',
		})

		expect(fetched).not.toHaveBeenCalled()
	})

	it.each([
		[
			'an error body',
			{
				fault: { faultstring: 'Invalid ApiKey' },
			},
		],
		[
			'events that are not a list',
			{
				_embedded: { events: {} },
				page: { totalElements: 1 },
			},
		],
		['text', 'nope'],
	])('refuses a malformed answer and stores nothing: %s', async (_name, body) => {
		answers(body)

		await expect(findEvents({ ...search, radiusKm: 32 })).rejects.toMatchObject({ kind: 'upstream-invalid' })
		const { rows } = await database.execute('SELECT key FROM lookup_cache WHERE provider = \'ticketmaster\' AND key LIKE \'%radius=32%\'')
		expect(rows).toEqual([])
	})

	it('names Ticketmaster\'s own limit as a limit, and a busy server as one to try again', async () => {
		answers({}, 429)
		await expect(findEvents({ ...search, radiusKm: 33 })).rejects.toMatchObject({ kind: 'quota' })

		answers({}, 503)
		await expect(findEvents({ ...search, radiusKm: 34 })).rejects.toMatchObject({ kind: 'transient' })
	})

	it('refuses days in the wrong order in the tool', async () => {
		expect(await searchEventsTool.execute!({
			lat: 48.1,
			lon: 11.6,
			from: '2026-12-06',
			until: '2026-12-03',
			radiusKm: 30,
		}, {} as never)).toEqual({
			status: 'error',
			errorMessage: 'The last day is before the first.',
		})
		expect(fetched).not.toHaveBeenCalled()
	})
})
