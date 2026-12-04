import { describe, expect, it } from 'vitest'
import { solarTimes } from '../solar'

const berlin = { lat: 52.52, lon: 13.405, timezone: 'Europe/Berlin' }
const taipei = { lat: 25.0339, lon: 121.5645, timezone: 'Asia/Taipei' }
const tromso = { lat: 69.6492, lon: 18.9553, timezone: 'Europe/Oslo' }

const minutes = (clock: string | null) => Number(clock!.slice(0, 2)) * 60 + Number(clock!.slice(3))

/** Within two minutes of a published time. */
function expectNear(actual: string | null, published: string) {
	expect(actual).toMatch(/^\d{2}:\d{2}$/)
	expect(Math.abs(minutes(actual) - minutes(published)), `${actual} against ${published}`).toBeLessThanOrEqual(2)
}

// Published times are from Open-Meteo's archive for the same positions, read on 2026-12-04.
// It prints Berlin without the summer hour, so that hour is added here.
describe('solarTimes', () => {
	it('gives Taipei\'s sunrise and sunset on Taipei\'s clock', () => {
		const summer = solarTimes({ ...taipei, date: '2026-06-21' })
		expectNear(summer.sunrise, '05:04')
		expectNear(summer.sunset, '18:46')

		const winter = solarTimes({ ...taipei, date: '2026-01-15' })
		expectNear(winter.sunrise, '06:40')
		expectNear(winter.sunset, '17:25')
	})

	it('gives Berlin\'s sunrise and sunset on Berlin\'s clock, in summer time', () => {
		const day = solarTimes({ ...berlin, date: '2026-06-21' })

		expectNear(day.sunrise, '04:43')
		expectNear(day.sunset, '21:33')
	})

	it('puts the light in order around the day', () => {
		const day = solarTimes({ ...berlin, date: '2026-06-21' })
		const order = [
			day.civilDawn,
			day.sunrise,
			day.goldenHourEnd,
			day.solarNoon,
			day.goldenHourStart,
			day.sunset,
			day.civilDusk,
		].map(minutes)

		expect(order).toEqual([...order].sort((a, b) => a - b))
		expect(new Set(order).size).toBe(order.length)
	})

	it('says where on the horizon the sun rises and sets', () => {
		const midsummer = solarTimes({ ...berlin, date: '2026-06-21' })
		const equinox = solarTimes({ ...taipei, date: '2026-03-20' })

		// Far to the north-east and north-west in a northern midsummer, due east and west at the equinox.
		expect(midsummer.sunriseAzimuth).toBeGreaterThan(40)
		expect(midsummer.sunriseAzimuth).toBeLessThan(55)
		expect(midsummer.sunsetAzimuth).toBeGreaterThan(305)
		expect(midsummer.sunsetAzimuth).toBeLessThan(320)
		expect(Math.abs(equinox.sunriseAzimuth! - 90)).toBeLessThanOrEqual(2)
		expect(Math.abs(equinox.sunsetAzimuth! - 270)).toBeLessThanOrEqual(2)
	})

	it('has no sunrise or sunset in Tromsø at midsummer, and says the sun stays up', () => {
		const day = solarTimes({ ...tromso, date: '2026-06-21' })

		expect(day).toMatchObject({
			sunrise: null,
			sunset: null,
			sunriseAzimuth: null,
			sunsetAzimuth: null,
			polar: 'day',
		})
		expect(day.solarNoon).toMatch(/^\d{2}:\d{2}$/)
	})

	it('has no sunrise or sunset in Tromsø at midwinter, and says the sun stays down', () => {
		const day = solarTimes({ ...tromso, date: '2026-12-21' })

		expect(day).toMatchObject({ sunrise: null, sunset: null, polar: 'night' })
		// The sky still brightens around noon.
		expect(day.civilDawn).toMatch(/^\d{2}:\d{2}$/)
		expect(day.civilDusk).toMatch(/^\d{2}:\d{2}$/)
	})

	it('uses the new clock on the day Berlin\'s clocks go forward', () => {
		const before = solarTimes({ ...berlin, date: '2026-03-28' })
		const day = solarTimes({ ...berlin, date: '2026-03-29' })

		expectNear(day.sunrise, '06:48')
		expectNear(day.sunset, '19:35')
		// The sun rose two minutes earlier; the clock says an hour later.
		expect(minutes(day.sunrise) - minutes(before.sunrise)).toBeGreaterThan(55)
	})

	it('uses the old clock again on the day Berlin\'s clocks go back', () => {
		const day = solarTimes({ ...berlin, date: '2026-10-25' })

		expectNear(day.sunrise, '06:49')
		expectNear(day.sunset, '16:50')
	})

	it('refuses a date or a zone that does not exist', () => {
		expect(() => solarTimes({ ...berlin, date: '2026-02-30' })).toThrow(RangeError)
		expect(() => solarTimes({ ...berlin, timezone: 'Europe/Nowhere', date: '2026-06-21' })).toThrow(RangeError)
	})
})
