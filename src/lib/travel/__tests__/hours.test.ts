import { afterEach, describe, expect, it, vi } from 'vitest'
import { LookupError } from '../../cache'
import { fromNominatim, hoursNear, openAt, pace, stopHours } from '../hours'

pace.apartMs = 0

// The lookup store of a test file is its own, in memory: files run side by side, and one on disk gets locked.
vi.mock('../../db', async () => {
	const { createClient } = await import('@libsql/client')
	return {
		database: createClient({ url: ':memory:' }),
	}
})

// 2027-03-15 is a Monday.
const on = (day: string, from: string, until: string, countryCode?: string) => ({ from: `${day}T${from}`, until: `${day}T${until}`, countryCode })

describe('openAt', () => {
	it('reads weekday ranges', () => {
		const hours = 'Mo-Fr 09:00-17:00; Sa 10:00-14:00'

		expect(openAt(hours, on('2027-03-15', '09:00', '17:00'))).toBe('open')
		expect(openAt(hours, on('2027-03-20', '10:30', '13:00'))).toBe('open')
		expect(openAt(hours, on('2027-03-20', '13:00', '15:00'))).toBe('closed')
		expect(openAt(hours, on('2027-03-15', '08:30', '10:00'))).toBe('closed')
	})

	it('knows a closed day', () => {
		expect(openAt('Tu-Su 10:00-18:00', on('2027-03-15', '11:00', '12:00'))).toBe('closed')
		expect(openAt('Mo-Su 10:00-18:00; Mo off', on('2027-03-15', '11:00', '12:00'))).toBe('closed')
		expect(openAt('Tu-Su 10:00-18:00', on('2027-03-16', '11:00', '12:00'))).toBe('open')
	})

	it('knows a lunch break: closed when the span reaches into it', () => {
		const hours = 'Mo-Sa 10:00-13:00,15:00-19:00'

		expect(openAt(hours, on('2027-03-15', '11:00', '13:00'))).toBe('open')
		expect(openAt(hours, on('2027-03-15', '12:30', '15:30'))).toBe('closed')
		expect(openAt(hours, on('2027-03-15', '13:30', '14:30'))).toBe('closed')
		expect(openAt(hours, on('2027-03-15', '15:00', '16:00'))).toBe('open')
	})

	it('is open at any time for 24/7', () => {
		expect(openAt('24/7', on('2027-03-15', '03:00', '04:00'))).toBe('open')
		expect(openAt('24/7', { from: '2027-03-15T22:00', until: '2027-03-16T02:00' })).toBe('open')
	})

	it('follows a span over midnight', () => {
		const bar = 'Fr-Sa 18:00-02:00'

		// 2027-03-19 is a Friday.
		expect(openAt(bar, { from: '2027-03-19T23:00', until: '2027-03-20T01:30' })).toBe('open')
		expect(openAt(bar, { from: '2027-03-19T23:00', until: '2027-03-20T03:00' })).toBe('closed')
		expect(openAt(bar, on('2027-03-20', '00:30', '01:30'))).toBe('open')
		expect(openAt(bar, { from: '2027-03-18T23:00', until: '2027-03-19T01:00' })).toBe('closed')
	})

	it('says unknown for text it cannot read, for no text and for a span that is not one', () => {
		expect(openAt('lunch and dinner', on('2027-03-15', '12:00', '13:00'))).toBe('unknown')
		expect(openAt('', on('2027-03-15', '12:00', '13:00'))).toBe('unknown')
		expect(openAt('  ', on('2027-03-15', '12:00', '13:00'))).toBe('unknown')
		expect(openAt(null, on('2027-03-15', '12:00', '13:00'))).toBe('unknown')
		expect(openAt('24/7', { from: 'Monday noon', until: '2027-03-15T13:00' })).toBe('unknown')
		expect(openAt('24/7', on('2027-02-30', '12:00', '13:00'))).toBe('unknown')
		expect(openAt('24/7', on('2027-03-15', '13:00', '12:00'))).toBe('unknown')
	})

	it('says unknown where the text itself does not settle it', () => {
		expect(openAt('Mo-Fr 10:00-18:00 "by appointment"', on('2027-03-15', '11:00', '12:00'))).toBe('unknown')
		expect(openAt('sunrise-sunset', on('2027-03-15', '11:00', '12:00'))).toBe('unknown')
	})

	it('closes on a public holiday of the country, and is unknown without the country or for one it has no holidays for', () => {
		const hours = 'Mo-Fr 10:00-18:00; PH off'

		// 1 May 2026 is a Friday and a public holiday in Portugal and Germany. 4 May is an ordinary Monday.
		expect(openAt(hours, on('2026-05-01', '11:00', '12:00', 'PT'))).toBe('closed')
		expect(openAt(hours, on('2026-05-01', '11:00', '12:00', 'de'))).toBe('closed')
		expect(openAt(hours, on('2026-05-04', '11:00', '12:00', 'PT'))).toBe('open')
		expect(openAt(hours, on('2026-05-01', '11:00', '12:00'))).toBe('unknown')
		expect(openAt(hours, on('2026-05-01', '11:00', '12:00', 'TW'))).toBe('unknown')
	})
})

// The shape of a Nominatim search answer with `extratags` and `namedetails`, cut down from live answers of 2026-12-04.
const answer = [
	{
		name: 'A Brasileira',
		category: 'amenity',
		type: 'cafe',
		extratags: { opening_hours: 'Mo-Su 08:00-24:00' },
		namedetails: { 'name': 'A Brasileira', 'name:pt': 'A Brasileira' },
	},
	{
		name: 'Museu Nacional do Azulejo',
		category: 'tourism',
		type: 'museum',
		extratags: { opening_hours: 'Tu-Su 10:00-18:00', website: 'https://example.org' },
		namedetails: { 'name': 'Museu Nacional do Azulejo', 'name:en': 'National Tile Museum' },
	},
	{
		name: 'Multibanco',
		extratags: { opening_hours: '' },
		namedetails: { name: 'Multibanco' },
	},
	{ name: 'Chafariz', extratags: null, namedetails: null },
]

// Answers are stored by name and position, and the store outlives a test: every test asks about its own spot.
function spot() {
	return {
		lat: Number((Math.random() * 60).toFixed(4)),
		lon: Number((Math.random() * 60).toFixed(4)),
	}
}

describe('hoursNear', () => {
	afterEach(() => vi.unstubAllGlobals())

	const nominatim = (body: unknown, status = 200) => {
		const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => new Response(JSON.stringify(body), { status }))
		vi.stubGlobal('fetch', fetchMock)
		return fetchMock
	}

	it('asks the map for the name around the stop, and finds its hours in any of its names', async () => {
		const fetchMock = nominatim(answer)

		const at = spot()

		expect(await hoursNear({ name: 'National Tile Museum', ...at })).toBe('Tu-Su 10:00-18:00')
		expect(await hoursNear({ name: 'National Tile Museum', ...at })).toBe('Tu-Su 10:00-18:00')
		// The second question is answered from the stored answer.
		expect(fetchMock).toHaveBeenCalledTimes(1)
		const [url, init] = fetchMock.mock.calls[0]!
		const asked = new URL(url)
		expect(asked.origin + asked.pathname).toBe('https://nominatim.openstreetmap.org/search')
		expect(asked.searchParams.get('q')).toBe('National Tile Museum')
		expect(asked.searchParams.get('bounded')).toBe('1')
		expect(asked.searchParams.get('extratags')).toBe('1')
		// The box is some 300 m to each side of the stop, west, north, east, south.
		expect(asked.searchParams.get('viewbox')).toBe([
			at.lon - 0.003,
			at.lat + 0.003,
			at.lon + 0.003,
			at.lat - 0.003,
		].map(side => side.toFixed(4)).join(','))
		expect(new Headers(init!.headers).get('User-Agent')).toContain('travel-helpers')
	})

	it('never takes a neighbour\'s hours', async () => {
		nominatim(answer)

		expect(await hoursNear({
			name: 'Pastelaria Benard',
			...spot(),
		})).toBeUndefined()
	})

	it('does not open a museum by the hours of the café named after it', async () => {
		nominatim([
			{
				name: 'Café do Museu Nacional do Azulejo',
				extratags: { opening_hours: 'Mo-Su 09:00-19:00' },
				namedetails: { name: 'Café do Museu Nacional do Azulejo' },
			},
		])

		expect(await hoursNear({
			name: 'Museu Nacional do Azulejo',
			...spot(),
		})).toBeUndefined()
	})

	it('keeps only named places with hours', () => {
		expect(fromNominatim(answer).map(place => place.names)).toEqual([
			['A Brasileira'],
			['Museu Nacional do Azulejo', 'National Tile Museum'],
		])
	})

	it('matches a name without its accents, and never a shorter or longer one', async () => {
		nominatim(answer)
		const at = spot()

		expect(await hoursNear({ name: 'a brasileira', ...at })).toBe('Mo-Su 08:00-24:00')
		expect(await hoursNear({ name: 'Museu Nacional do Azulejó', ...at })).toBe('Tu-Su 10:00-18:00')
		// One name holding the other whole is another place.
		expect(await hoursNear({ name: 'Café A Brasileira', ...at })).toBeUndefined()
		expect(await hoursNear({ name: 'Museu', ...at })).toBeUndefined()
	})

	it('asks by the name before the brackets, then by the one inside', async () => {
		const fetchMock = vi.fn(async (url: string) => new Response(JSON.stringify(new URL(url).searchParams.get('q') === 'Museu Nacional do Azulejo'
			? answer
			: [])))
		vi.stubGlobal('fetch', fetchMock)

		expect(await hoursNear({
			name: 'Tile Museum (Museu Nacional do Azulejo)',
			...spot(),
		})).toBe('Tu-Su 10:00-18:00')
		expect(fetchMock.mock.calls.map(([url]) => new URL(url).searchParams.get('q'))).toEqual(['Tile Museum', 'Museu Nacional do Azulejo'])
	})

	it('refuses an answer that is not Nominatim\'s shape, and stores nothing of it', async () => {
		const fetchMock = nominatim({ error: 'Unable to geocode' })
		const at = spot()

		await expect(hoursNear({ name: 'X', ...at })).rejects.toMatchObject({ kind: 'upstream-invalid' })
		await expect(hoursNear({ name: 'X', ...at })).rejects.toBeInstanceOf(LookupError)
		expect(fetchMock).toHaveBeenCalledTimes(2)
	})

	it('names a busy server as a passing failure', async () => {
		nominatim('busy', 503)

		await expect(hoursNear({
			name: 'X',
			...spot(),
		})).rejects.toMatchObject({ kind: 'transient', provider: 'nominatim' })
	})

	it('asks one at a time, a pause apart', async () => {
		pace.apartMs = 40
		const times: number[] = []
		vi.stubGlobal('fetch', vi.fn(async () => {
			times.push(Date.now())
			return new Response('[]')
		}))
		try {
			await Promise.all([
				hoursNear({
					name: 'One',
					...spot(),
				}),
				hoursNear({
					name: 'Two',
					...spot(),
				}),
			])
		}
		finally {
			pace.apartMs = 0
		}

		expect(times).toHaveLength(2)
		expect(times[1]! - times[0]!).toBeGreaterThanOrEqual(35)
	})
})

describe('stopHours', () => {
	const google = {
		places: [
			{
				id: 'ChIJcafe',
				displayName: { text: 'Cafe Azul' },
				location: { latitude: 0, longitude: 0 },
				regularOpeningHours: {
					periods: [
						{
							open: { day: 1, hour: 8, minute: 0 },
							close: { day: 1, hour: 20, minute: 0 },
						},
					],
				},
			},
		],
	}
	const mapped = [
		{
			name: 'Cafe Azul',
			extratags: { opening_hours: 'Mo-Fr 09:00-19:00' },
			namedetails: { name: 'Cafe Azul' },
		},
	]
	let n = 0
	/** A spot no other test asked about, so nothing is remembered for it. */
	const somewhere = () => ({ name: 'Cafe Azul', lat: 41 + (++n) / 1000, lon: -8.6 })
	const asked = (fetched: ReturnType<typeof vi.fn>, host: string) => fetched.mock.calls.filter(([url]) => String(url).includes(host)).length
	const web = (googleStatus = 200) => {
		// Google is asked twice: a search for the place's id, then the details of that id.
		const fetched = vi.fn(async (url: string) => String(url).includes('googleapis')
			? new Response(JSON.stringify(String(url).endsWith(':searchText')
					? google
					: google.places[0]), { status: googleStatus })
			: new Response(JSON.stringify(mapped)))
		vi.stubGlobal('fetch', fetched)
		return fetched
	}

	afterEach(() => {
		vi.unstubAllGlobals()
		vi.unstubAllEnvs()
	})

	it('asks only the map when Google is not set up', async () => {
		vi.stubEnv('GOOGLE_MAPS_API_KEY', '')
		const fetched = web()

		expect(await stopHours(somewhere(), 'missing')).toBe('Mo-Fr 09:00-19:00')
		expect(asked(fetched, 'googleapis')).toBe(0)
	})

	it('asks Google first when it is set up, marks the answer as not to be kept, and leaves the map alone', async () => {
		vi.stubEnv('GOOGLE_MAPS_API_KEY', 'test-key')
		const fetched = web()
		const stop = somewhere()
		google.places[0]!.location = { latitude: stop.lat, longitude: stop.lon }

		expect(await stopHours(stop, 'missing')).toEqual({ text: 'Mo 08:00-20:00', by: 'Google Maps' })
		expect(asked(fetched, 'googleapis.com/v1/places:searchText')).toBe(1)
		expect(asked(fetched, 'googleapis.com/v1/places/ChIJcafe')).toBe(1)
		expect(asked(fetched, 'nominatim')).toBe(0)
	})

	it('does not take the hours of a namesake across town for the stop\'s, and asks the map', async () => {
		vi.stubEnv('GOOGLE_MAPS_API_KEY', 'test-key')
		const fetched = web()
		const stop = somewhere()
		// Google's first answer is a place of that name four kilometres south.
		google.places[0]!.location = { latitude: stop.lat - 0.036, longitude: stop.lon }

		expect(await stopHours(stop, 'missing')).toBe('Mo-Fr 09:00-19:00')
		expect(asked(fetched, 'googleapis.com/v1/places/ChIJcafe')).toBe(1)
		expect(asked(fetched, 'nominatim')).toBe(1)
	})

	it('falls back to the map when Google cannot be asked', async () => {
		vi.stubEnv('GOOGLE_MAPS_API_KEY', 'test-key')
		const fetched = web(403)

		expect(await stopHours(somewhere(), 'missing')).toBe('Mo-Fr 09:00-19:00')
		expect(asked(fetched, 'googleapis')).toBe(1)
	})

	it('spends no Google request on setting the map beside a stop\'s own page', async () => {
		vi.stubEnv('GOOGLE_MAPS_API_KEY', 'test-key')
		const fetched = web()

		expect(await stopHours(somewhere(), 'compare')).toBe('Mo-Fr 09:00-19:00')
		expect(asked(fetched, 'googleapis')).toBe(0)
	})
})
