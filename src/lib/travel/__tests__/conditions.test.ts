import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { conditionsTool } from '../../../mastra/tools/conditions-tool'
import { database } from '../../db'
import { airBand, airQuality, airSchema, elevation, seaConditions, seaSchema, toAirDay, toSeaDay } from '../conditions'

vi.mock('../../db', async () => {
	const { createClient } = await import('@libsql/client')
	return {
		database: createClient({ url: ':memory:' }),
	}
})

// Shapes read from Open-Meteo on 2026-12-04 for Lisbon and Munich, shortened to four hours.
const time = [
	'2026-12-06T00:00',
	'2026-12-06T08:00',
	'2026-12-06T12:00',
	'2026-12-06T20:00',
]
const lisbonAir = {
	latitude: 38.7,
	longitude: -9.1,
	timezone: 'Europe/Lisbon',
	hourly: {
		time,
		european_aqi: [44, 47, 41, 44],
		pm2_5: [22.3, 26.4, 16.7, 22.5],
		uv_index: [0, 0.05, 2.4, 0],
	},
}
const lisbonSea = {
	latitude: 38.708336,
	longitude: -9.208328,
	hourly: {
		time,
		sea_surface_temperature: [16.3, 16.2, 16.2, 16.3],
	},
	daily: {
		time: ['2026-12-06'],
		wave_height_max: [1],
	},
}
const munichSea = {
	latitude: 48.125008,
	longitude: 11.541672,
	hourly: {
		time,
		sea_surface_temperature: [null, null, null, null],
	},
	daily: {
		time: ['2026-12-06'],
		wave_height_max: [null],
	},
}
const tooFar = { error: true, reason: 'Parameter \'start_date\' is out of allowed range from 2013-01-01 to 2026-12-10' }

describe('airBand', () => {
	it('names the index by its bands', () => {
		expect([
			0,
			19,
			20,
			40,
			59,
			60,
			80,
			99,
			100,
			180,
		].map(airBand)).toEqual([
			'good',
			'good',
			'fair',
			'moderate',
			'moderate',
			'poor',
			'very poor',
			'very poor',
			'extremely poor',
			'extremely poor',
		])
	})
})

describe('toAirDay', () => {
	it('takes the worst hour of the index, the mean of the dust and the highest UV', () => {
		expect(toAirDay(airSchema.parse(lisbonAir), '2026-12-06')).toEqual({
			date: '2026-12-06',
			europeanAqi: 47,
			band: 'moderate',
			pm25: 22,
			uvIndex: 2.4,
		})
	})

	it('keeps what is unknown unknown, and has no day when nothing is known', () => {
		const some = airSchema.parse({
			hourly: {
				time,
				european_aqi: [null, null, null, null],
				pm2_5: [null, 10, null, 14],
				uv_index: [null, null, null, null],
			},
		})
		const none = airSchema.parse({
			hourly: {
				time,
				european_aqi: [null, null, null, null],
				pm2_5: [null, null, null, null],
				uv_index: [null, null, null, null],
			},
		})

		expect(toAirDay(some, '2026-12-06')).toEqual({
			date: '2026-12-06',
			europeanAqi: null,
			band: null,
			pm25: 12,
			uvIndex: null,
		})
		expect(toAirDay(none, '2026-12-06')).toBeUndefined()
	})

	it('refuses lists of different length or of the wrong kind', () => {
		expect(airSchema.safeParse({
			hourly: {
				...lisbonAir.hourly,
				pm2_5: [1],
			},
		}).success).toBe(false)
		expect(airSchema.safeParse({
			hourly: {
				...lisbonAir.hourly,
				uv_index: ['low', 'low', 'low', 'low'],
			},
		}).success).toBe(false)
		expect(airSchema.safeParse({}).success).toBe(false)
	})
})

describe('toSeaDay', () => {
	it('reads the waves, the mean water temperature and where the numbers are for', () => {
		expect(toSeaDay(seaSchema.parse(lisbonSea), '2026-12-06')).toEqual({
			date: '2026-12-06',
			waveHeightM: 1,
			seaTempC: 16.3,
			at: { lat: 38.708336, lon: -9.208328 },
		})
	})

	it('has no day inland, where every value is empty', () => {
		expect(toSeaDay(seaSchema.parse(munichSea), '2026-12-06')).toBeUndefined()
	})

	it('keeps a sea with waves and no temperature', () => {
		expect(toSeaDay(seaSchema.parse({ ...lisbonSea, hourly: munichSea.hourly }), '2026-12-06')).toMatchObject({ waveHeightM: 1, seaTempC: null })
	})
})

describe('the lookups', () => {
	let fetched: ReturnType<typeof vi.fn<(url: URL) => Promise<Response>>>
	let answers: Record<string, [body: unknown, status?: number]>
	// Each test asks for its own spot, so no stored answer of another test is in the way.
	let spot = 0
	const here = () => ({ lat: 10 + (spot += 1), lon: 20 })

	beforeEach(() => {
		answers = {}
		fetched = vi.fn(async (url: URL) => {
			const [body, status = 200] = answers[url.hostname] ?? [{}, 500]
			return new Response(JSON.stringify(body), { status })
		})
		vi.stubGlobal('fetch', fetched)
	})
	afterEach(() => vi.unstubAllGlobals())

	it('asks for the air of one day at the place, rounded, and says where it is from', async () => {
		answers['air-quality-api.open-meteo.com'] = [lisbonAir]

		const air = await airQuality({ lat: 38.7139, lon: -9.1394, date: '2026-12-06' })

		expect(air).toMatchObject({
			available: true,
			europeanAqi: 47,
			band: 'moderate',
			pm25: 22,
			uvIndex: 2.4,
			source: 'Open-Meteo air quality (CAMS)',
		})
		expect(Object.fromEntries(fetched.mock.calls[0]![0].searchParams)).toEqual({
			latitude: '38.71',
			longitude: '-9.14',
			timezone: 'auto',
			start_date: '2026-12-06',
			end_date: '2026-12-06',
			hourly: 'european_aqi,pm2_5,uv_index',
		})
	})

	it('answers the same question from the stored answer, under Open-Meteo\'s count', async () => {
		answers['air-quality-api.open-meteo.com'] = [lisbonAir]
		const at = {
			...here(),
			date: '2026-12-06',
		}

		await airQuality(at)
		await airQuality(at)

		expect(fetched).toHaveBeenCalledTimes(1)
		const { rows } = await database.execute('SELECT DISTINCT provider FROM lookup_cache')
		expect(rows.map(row => row.provider)).toEqual(['open-meteo'])
	})

	it('says a day is out of reach when Open-Meteo has no run for it, for air and for sea', async () => {
		answers['air-quality-api.open-meteo.com'] = [tooFar, 400]
		answers['marine-api.open-meteo.com'] = [tooFar, 400]
		const at = {
			...here(),
			date: '2027-06-01',
		}

		expect(await airQuality(at)).toEqual({ available: false, reason: 'Air quality is forecast only a few days ahead. That day is out of reach.' })
		expect(await seaConditions(at)).toEqual({ available: false, reason: 'The sea is forecast only about a week ahead. That day is out of reach.' })
	})

	it('has a sea in Lisbon and none in Munich', async () => {
		answers['marine-api.open-meteo.com'] = [lisbonSea]
		expect(await seaConditions({
			...here(),
			date: '2026-12-06',
		})).toMatchObject({
			available: true,
			waveHeightM: 1,
			seaTempC: 16.3,
			source: 'Open-Meteo marine forecast',
		})

		answers['marine-api.open-meteo.com'] = [munichSea]
		await expect(seaConditions({
			...here(),
			date: '2026-12-06',
		})).rejects.toMatchObject({ kind: 'unsupported-region' })
	})

	it('reads a height in whole metres and keeps it', async () => {
		answers['api.open-meteo.com'] = [
			{
				elevation: [524.4],
			},
		]
		const at = here()

		expect(await elevation(at)).toEqual({ elevationM: 524, source: 'Open-Meteo elevation (Copernicus terrain model)' })
		await elevation(at)
		expect(fetched).toHaveBeenCalledTimes(1)
	})

	it.each([
		[
			'air',
			'air-quality-api.open-meteo.com',
			{
				hourly: {
					time,
					european_aqi: [1],
				},
			},
			(at: { lat: number, lon: number }) => airQuality({ ...at, date: '2026-12-06' }),
		],
		[
			'sea',
			'marine-api.open-meteo.com',
			{ hourly: lisbonSea.hourly },
			(at: { lat: number, lon: number }) => seaConditions({ ...at, date: '2026-12-06' }),
		],
		[
			'height',
			'api.open-meteo.com',
			{ elevation: [] },
			(at: { lat: number, lon: number }) => elevation(at),
		],
		[
			'another refusal',
			'api.open-meteo.com',
			{ error: true, reason: 'Latitude must be in range of -90 to 90°.' },
			(at: { lat: number, lon: number }) => elevation(at),
		],
	])('refuses a malformed answer and stores nothing: %s', async (_name, host, body, ask) => {
		answers[host] = [body]
		const before = (await database.execute('SELECT count(*) AS n FROM lookup_cache')).rows[0]!.n

		await expect(ask(here())).rejects.toMatchObject({ kind: 'upstream-invalid', provider: 'open-meteo' })
		expect((await database.execute('SELECT count(*) AS n FROM lookup_cache')).rows[0]!.n).toBe(before)
	})

	it('names a busy server as one to try again', async () => {
		answers['marine-api.open-meteo.com'] = [{}, 503]

		await expect(seaConditions({
			...here(),
			date: '2026-12-06',
		})).rejects.toMatchObject({ kind: 'transient' })
	})

	it('answers in the tool with air and its flags, the sea and the height', async () => {
		answers['air-quality-api.open-meteo.com'] = [
			{
				hourly: {
					time,
					european_aqi: [30, 75, 61, 40],
					pm2_5: [30, 40, 35, 31],
					uv_index: [0, 3, 8.5, 0],
				},
			},
		]
		answers['marine-api.open-meteo.com'] = [lisbonSea]
		answers['api.open-meteo.com'] = [
			{
				elevation: [45],
			},
		]

		const answer = await conditionsTool.execute!({
			...here(),
			date: '2026-12-06',
		}, {} as never) as { status: string, result: Record<string, any> }

		expect(answer.status).toBe('success')
		expect(answer.result.air).toMatchObject({ europeanAqi: 75, band: 'poor' })
		expect(answer.result.air.flags).toEqual([
			{
				flag: 'poor-air',
				value: 75,
				unit: 'EAQI',
				limit: 60,
			},
			{
				flag: 'high-uv',
				value: 8.5,
				unit: 'UV index',
				limit: 8,
			},
		])
		expect(answer.result.sea).toMatchObject({ available: true, waveHeightM: 1 })
		expect(answer.result.height).toEqual({ elevationM: 45, source: 'Open-Meteo elevation (Copernicus terrain model)' })
	})

	it('says there is no sea inland, and keeps the parts that answered when one fails', async () => {
		answers['air-quality-api.open-meteo.com'] = [lisbonAir]
		answers['marine-api.open-meteo.com'] = [munichSea]

		const answer = await conditionsTool.execute!({
			...here(),
			date: '2026-12-06',
		}, {} as never) as { status: string, result: Record<string, any> }

		expect(answer.status).toBe('success')
		expect(answer.result.air.flags).toEqual([])
		expect(answer.result.sea).toEqual({ available: false, reason: 'No sea near this place.' })
		expect(answer.result.height).toEqual({ available: false, reason: 'The weather lookup cannot be reached right now. Try again in a minute.' })
	})

	it('wants a place or a position in the tool', async () => {
		expect(await conditionsTool.execute!({ date: '2026-12-06' }, {} as never)).toEqual({ status: 'error', errorMessage: 'Give a place name, or both lat and lon.' })
		expect(fetched).not.toHaveBeenCalled()
	})
})
