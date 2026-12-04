import * as SunCalc from 'suncalc'

export interface SolarQuery {
	lat: number
	lon: number
	/** The day as the place counts it, `YYYY-MM-DD`. */
	date: string
	/** IANA name, such as `Asia/Taipei`. */
	timezone: string
}

/**
 * The sun over one day at one place. Every time is `HH:MM` on the place's own
 * clock; `null` means it does not happen that day. Bearings are degrees
 * clockwise from north.
 */
export interface SolarTimes {
	date: string
	timezone: string
	/** Morning blue hour starts: the sun is 6° below the horizon. */
	civilDawn: string | null
	sunrise: string | null
	/** The soft morning light ends: the sun is 6° above the horizon. */
	goldenHourEnd: string | null
	solarNoon: string
	/** The soft evening light starts. */
	goldenHourStart: string | null
	sunset: string | null
	/** Evening blue hour ends. */
	civilDusk: string | null
	/** Where on the horizon the sun comes up. */
	sunriseAzimuth: number | null
	sunsetAzimuth: number | null
	/** Set when the sun stays up, or stays down, the whole day. */
	polar?: 'day' | 'night'
}

/** Minutes the zone is ahead of UTC at that moment. */
function offsetMinutes(at: Date, timezone: string): number {
	const parts = new Intl.DateTimeFormat('en-US', {
		timeZone: timezone,
		hourCycle: 'h23',
		year: 'numeric',
		month: 'numeric',
		day: 'numeric',
		hour: 'numeric',
		minute: 'numeric',
		second: 'numeric',
	}).formatToParts(at)
	const part = (type: string) => Number(parts.find(entry => entry.type === type)!.value)
	const wall = Date.UTC(part('year'), part('month') - 1, part('day'), part('hour'), part('minute'), part('second'))
	return Math.round((wall - at.getTime()) / 60_000)
}

/**
 * Sunrise, sunset and the light around them, worked out from the position and
 * the date alone. Throws a `RangeError` for a date or zone that does not exist.
 */
export function solarTimes({ lat, lon, date, timezone }: SolarQuery): SolarTimes {
	const utcNoon = new Date(`${date}T12:00:00Z`)
	if (Number.isNaN(utcNoon.getTime()) || utcNoon.toISOString().slice(0, 10) !== date)
		throw new RangeError(`${date} is not a date`)

	// Noon on the place's clock: far from both midnights, and from the hour a clock change skips or repeats.
	const offset = offsetMinutes(utcNoon, timezone)
	const localNoon = new Date(utcNoon.getTime() - offset * 60_000)
	const times = SunCalc.getTimes(localNoon, lat, lon, 0, offset)

	const clock = new Intl.DateTimeFormat('en-GB', {
		timeZone: timezone,
		hourCycle: 'h23',
		hour: '2-digit',
		minute: '2-digit',
	})
	// Rounded to the nearest minute, as an almanac prints it.
	const local = (at: Date | null) => at
		? clock.format(new Date(Math.round(at.getTime() / 60_000) * 60_000))
		: null
	const bearing = (at: Date | null) => at
		? Math.round(SunCalc.getPosition(at, lat, lon).azimuth)
		: null

	return {
		date,
		timezone,
		civilDawn: local(times.dawn),
		sunrise: local(times.sunrise),
		goldenHourEnd: local(times.goldenHourEnd),
		solarNoon: local(times.solarNoon)!,
		goldenHourStart: local(times.goldenHour),
		sunset: local(times.sunset),
		civilDusk: local(times.dusk),
		sunriseAzimuth: bearing(times.sunrise),
		sunsetAzimuth: bearing(times.sunset),
		...(times.alwaysUp
			? { polar: 'day' as const }
			: times.alwaysDown
				? { polar: 'night' as const }
				: {}),
	}
}
