import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { hazardsTool } from '../../../mastra/tools/hazards-tool'
import { LookupError } from '../../cache'
import { fromGdacs, fromUsgs, gdacsSchema, hazardsNear, usgsSchema } from '../hazards'

vi.mock('../../db', async () => {
	const { createClient } = await import('@libsql/client')
	return {
		database: createClient({ url: ':memory:' }),
	}
})

// Shapes read from GDACS and USGS on 2026-12-04, shortened to the fields in use.
function alert(over: Record<string, unknown> = {}, coordinates = [121.6, 22.0]) {
	return {
		type: 'Feature',
		geometry: { type: 'Point', coordinates },
		properties: {
			eventtype: 'TC',
			eventid: 1001346,
			name: 'Tropical Cyclone KOTO-26',
			country: 'Taiwan, , Philippines',
			alertlevel: 'Orange',
			iscurrent: 'true',
			fromdate: '2026-11-28T06:00:00',
			todate: '2026-12-03T06:00:00',
			url: { report: 'https://www.gdacs.org/report.aspx?eventid=1001346&eventtype=TC' },
			...over,
		},
	}
}
function quake(over: Record<string, unknown> = {}, coordinates = [121.5, 21.9, 10]) {
	return {
		type: 'Feature',
		id: 'us6000udef',
		geometry: { type: 'Point', coordinates },
		properties: {
			mag: 5.3,
			place: '83 km ESE of Hengchun, Taiwan',
			time: Date.parse('2026-12-02T03:14:00Z'),
			url: 'https://earthquake.usgs.gov/earthquakes/eventpage/us6000udef',
			...over,
		},
	}
}
const hengchun = { lat: 22.0, lon: 120.75 }

describe('fromGdacs', () => {
	it('reads an alert with its kind, level, span, tidied countries and report link', () => {
		expect(fromGdacs(gdacsSchema.parse({
			features: [
				alert(),
			],
		}))).toEqual([
			{
				id: 'gdacs:TC:1001346',
				kind: 'cyclone',
				level: 'orange',
				name: 'Tropical Cyclone KOTO-26',
				place: 'Taiwan, Philippines',
				date: '2026-11-28T06:00:00Z',
				until: '2026-12-03T06:00:00Z',
				lon: 121.6,
				lat: 22.0,
				url: 'https://www.gdacs.org/report.aspx?eventid=1001346&eventtype=TC',
				source: 'GDACS',
			},
		])
	})

	it('gives an earthquake its magnitude and a single moment no end', () => {
		const [event] = fromGdacs(gdacsSchema.parse({
			features: [
				alert({
					eventtype: 'EQ',
					alertlevel: 'Red',
					todate: '2026-11-28T06:00:00',
					severitydata: { severity: 7.1 },
				}),
			],
		}))

		expect(event).toMatchObject({ kind: 'earthquake', level: 'red', magnitude: 7.1 })
		expect(event).not.toHaveProperty('until')
	})

	it('drops an entry it cannot read, a drought, a green alert and a link that leads elsewhere', () => {
		const events = fromGdacs(gdacsSchema.parse({
			features: [
				alert(),
				alert({ eventtype: 'DR' }),
				alert({ alertlevel: 'Green' }),
				alert({
					url: { report: 'https://example.com/report' },
				}),
				alert({}, [200, 95]),
				{ nothing: true },
			],
		}))

		expect(events.map(event => event.id)).toEqual(['gdacs:TC:1001346'])
	})

	it('refuses a list where nothing can be read, and an answer that is no list', () => {
		expect(() => fromGdacs({
			features: [
				{ nothing: true },
				alert({ eventid: 'x' }),
			],
		})).toThrowError(LookupError)
		expect(fromGdacs({ features: [] })).toEqual([])
		expect(gdacsSchema.safeParse({ features: 'none' }).success).toBe(false)
		expect(gdacsSchema.safeParse(undefined).success).toBe(false)
	})
})

describe('fromUsgs', () => {
	it('reads an earthquake with its magnitude, place, UTC time and link', () => {
		expect(fromUsgs(usgsSchema.parse({
			features: [
				quake(),
			],
		}))).toEqual([
			{
				id: 'usgs:us6000udef',
				kind: 'earthquake',
				magnitude: 5.3,
				name: 'Magnitude 5.3 earthquake',
				place: '83 km ESE of Hengchun, Taiwan',
				date: '2026-12-02T03:14:00.000Z',
				lon: 121.5,
				lat: 21.9,
				url: 'https://earthquake.usgs.gov/earthquakes/eventpage/us6000udef',
				source: 'USGS',
			},
		])
	})

	it('keeps an earthquake without a place name and drops one without a magnitude', () => {
		const events = fromUsgs(usgsSchema.parse({
			features: [
				quake({ place: null }),
				{
					...quake({ mag: null }),
					id: 'us1',
				},
			],
		}))

		expect(events).toHaveLength(1)
		expect(events[0].place).toBe('')
	})

	it('refuses a list where nothing can be read', () => {
		expect(() => fromUsgs({
			features: [
				quake({ url: 'http://elsewhere.example' }),
			],
		})).toThrowError(LookupError)
		expect(usgsSchema.safeParse({}).success).toBe(false)
	})
})

describe('hazardsNear', () => {
	const fetched = vi.fn<typeof fetch>()
	// Every test asks on another day, so no test is answered from what another stored.
	let now = Date.parse('2026-12-04T09:00:00Z')
	const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })

	function answers({ gdacs, usgs }: { gdacs: () => Response | Promise<Response>, usgs: () => Response | Promise<Response> }) {
		fetched.mockImplementation(async url => String(url).includes('gdacs.org')
			? gdacs()
			: usgs())
	}

	beforeEach(() => {
		now += 100 * 24 * 60 * 60 * 1000
		fetched.mockReset()
		vi.stubGlobal('fetch', fetched)
	})
	afterEach(() => vi.unstubAllGlobals())

	const near = (alertTime = '2026-12-02T03:14:30', over: Record<string, unknown> = {}) => alert({
		eventtype: 'EQ',
		eventid: 77,
		name: 'Earthquake in Taiwan',
		alertlevel: 'Red',
		fromdate: alertTime,
		todate: alertTime,
		severitydata: { severity: 5.4 },
		...over,
	}, [121.45, 21.95])

	it('asks both for the days and the place, and names itself', async () => {
		answers({
			gdacs: () => json({ features: [] }),
			usgs: () => json({ features: [] }),
		})

		const found = await hazardsNear({ ...hengchun, withinKm: 300, sinceDays: 14 }, now)

		expect(found).toEqual({
			events: [],
			missing: [],
			retrievedAt: new Date(now).toISOString(),
		})
		const urls = fetched.mock.calls.map(([url]) => new URL(String(url)))
		const toGdacs = urls.find(url => url.hostname === 'www.gdacs.org')!
		const toUsgs = urls.find(url => url.hostname === 'earthquake.usgs.gov')!
		const since = new Date(now - 14 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10)
		expect(Object.fromEntries(toGdacs.searchParams)).toEqual({
			fromDate: since,
			toDate: new Date(now).toISOString().slice(0, 10),
			alertlevel: 'orange;red',
			eventlist: 'EQ;TC;FL;VO;WF',
		})
		expect(Object.fromEntries(toUsgs.searchParams)).toEqual({
			format: 'geojson',
			latitude: '22.00',
			longitude: '120.75',
			maxradiuskm: '300',
			starttime: since,
			minmagnitude: '4.5',
			orderby: 'time',
			limit: '50',
		})
		for (const [, init] of fetched.mock.calls)
			expect(new Headers(init?.headers).get('User-Agent')).toContain('travel-helpers')
	})

	it('lists what is within reach nearest first, with the distance, and leaves out what is far', async () => {
		answers({
			gdacs: () => json({
				features: [
					alert(),
					alert({ eventid: 2, name: 'Flood in Spain', country: 'Spain' }, [-3.7, 40.4]),
				],
			}),
			usgs: () => json({
				features: [
					quake(),
				],
			}),
		})

		const { events } = await hazardsNear({ ...hengchun, withinKm: 300, sinceDays: 14 }, now)

		expect(events.map(event => [event.id, event.distanceKm])).toEqual([
			['usgs:us6000udef', 78],
			['gdacs:TC:1001346', 88],
		])
		expect(events[0]).not.toHaveProperty('lat')
		expect(events[0]).not.toHaveProperty('level')
	})

	it('lists an earthquake both know once, as the USGS entry with the alert level', async () => {
		answers({
			gdacs: () => json({
				features: [
					near(),
				],
			}),
			usgs: () => json({
				features: [
					quake(),
				],
			}),
		})

		const { events } = await hazardsNear({ ...hengchun, withinKm: 300, sinceDays: 14 }, now)

		expect(events).toHaveLength(1)
		expect(events[0]).toMatchObject({
			id: 'usgs:us6000udef',
			source: 'USGS',
			magnitude: 5.3,
			level: 'red',
		})
		// The other source's id comes along, so a watch knows the event when only that source answers.
		expect(events[0].also).toHaveLength(1)
		expect(events[0].also![0]).toMatch(/^gdacs:EQ:/)
	})

	it('keeps two earthquakes apart when they are minutes or a cyclone apart', async () => {
		answers({
			gdacs: () => json({
				features: [
					near('2026-12-02T03:30:00'),
					alert({}, [121.5, 21.9]),
				],
			}),
			usgs: () => json({
				features: [
					quake(),
				],
			}),
		})

		const { events } = await hazardsNear({ ...hengchun, withinKm: 300, sinceDays: 14 }, now)

		expect(events.map(event => event.id).sort()).toEqual(['gdacs:EQ:77', 'gdacs:TC:1001346', 'usgs:us6000udef'])
		expect(events.find(event => event.id === 'usgs:us6000udef')).not.toHaveProperty('level')
	})

	it('reads no content from GDACS as nothing found', async () => {
		answers({
			gdacs: () => new Response(null, { status: 204 }),
			usgs: () => json({
				features: [
					quake(),
				],
			}),
		})

		const found = await hazardsNear({ ...hengchun, withinKm: 300, sinceDays: 14 }, now)

		expect(found.missing).toEqual([])
		expect(found.events).toHaveLength(1)
	})

	it('names the source that failed and keeps the other\'s answer', async () => {
		answers({
			gdacs: () => json({}, 503),
			usgs: () => json({
				features: [
					quake(),
				],
			}),
		})
		const withoutAlerts = await hazardsNear({ ...hengchun, withinKm: 300, sinceDays: 14 }, now)

		expect(withoutAlerts.missing).toEqual(['gdacs'])
		expect(withoutAlerts.events.map(event => event.id)).toEqual(['usgs:us6000udef'])

		answers({
			gdacs: () => json({
				features: [
					alert(),
				],
			}),
			usgs: () => json({ features: 'none' }),
		})
		const withoutQuakes = await hazardsNear({
			lat: 22.1,
			lon: 120.8,
			withinKm: 300,
			sinceDays: 7,
		}, now)

		expect(withoutQuakes.missing).toEqual(['usgs'])
		expect(withoutQuakes.events.map(event => event.id)).toEqual(['gdacs:TC:1001346'])
	})

	it('fails when neither answers, and stores no answer it could not read', async () => {
		answers({
			gdacs: () => json({
				features: [
					{ nothing: true },
				],
			}),
			usgs: () => json({}, 500),
		})

		await expect(hazardsNear({ ...hengchun, withinKm: 300, sinceDays: 14 }, now)).rejects.toMatchObject({ kind: 'upstream-invalid', provider: 'gdacs' })

		answers({
			gdacs: () => json({
				features: [
					alert(),
				],
			}),
			usgs: () => json({ features: [] }),
		})
		const second = await hazardsNear({ ...hengchun, withinKm: 300, sinceDays: 14 }, now)

		expect(second.events.map(event => event.id)).toEqual(['gdacs:TC:1001346'])
	})

	it('asks once within the hour', async () => {
		answers({
			gdacs: () => json({
				features: [
					alert(),
				],
			}),
			usgs: () => json({
				features: [
					quake(),
				],
			}),
		})

		await hazardsNear({ ...hengchun, withinKm: 300, sinceDays: 14 }, now)
		await hazardsNear({ ...hengchun, withinKm: 300, sinceDays: 14 }, now)

		expect(fetched).toHaveBeenCalledTimes(2)
	})

	describe('the tool', () => {
		beforeEach(() => vi.setSystemTime(now))
		afterEach(() => vi.useRealTimers())

		it('says which source could not be asked, so silence is not read as safety', async () => {
			answers({
				gdacs: () => json({}, 503),
				usgs: () => json({
					features: [
						quake(),
					],
				}),
			})

			const answer = await hazardsTool.execute!({
				lat: 22,
				lon: 120.75,
				withinKm: 300,
				sinceDays: 14,
			}, {} as never)

			expect(answer).toMatchObject({
				status: 'success',
				result: {
					withinKm: 300,
					sinceDays: 14,
					events: [
						{ id: 'usgs:us6000udef', distanceKm: 78 },
					],
					notAsked: ['GDACS alerts could not be reached, so what they would report is unknown.'],
				},
			})
		})

		it('returns an error instead of throwing, and wants a place', async () => {
			answers({
				gdacs: () => json({}, 503),
				usgs: () => json({}, 503),
			})

			const failed = await hazardsTool.execute!({
				lat: 22,
				lon: 120.75,
				withinKm: 300,
				sinceDays: 14,
			}, {} as never)
			const nowhere = await hazardsTool.execute!({ lat: 22, withinKm: 300, sinceDays: 14 }, {} as never)

			expect(failed).toMatchObject({ status: 'error' })
			expect((failed as { errorMessage: string }).errorMessage).not.toBe('')
			expect(nowhere).toEqual({ status: 'error', errorMessage: 'Give a place name, or both lat and lon.' })
		})
	})
})
