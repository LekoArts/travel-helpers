import type { Point } from './places'
import { z } from 'zod'
import { DAY_MS, httpFailure, LookupError, lookups } from '../cache'

const LOCAL = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/

/** What a zone's clock shows at an instant, as the same numbers read in UTC. */
function shown(at: number, zone: string): number {
	const parts = new Intl.DateTimeFormat('en-US', {
		timeZone: zone,
		hourCycle: 'h23',
		year: 'numeric',
		month: 'numeric',
		day: 'numeric',
		hour: 'numeric',
		minute: 'numeric',
	}).formatToParts(at)
	const part = (type: string): number => Number(parts.find(p => p.type === type)!.value)
	return Date.UTC(part('year'), part('month') - 1, part('day'), part('hour'), part('minute'))
}

/**
 * The instant at which a zone's clock shows `YYYY-MM-DDTHH:MM`. Nothing for
 * text in another form or a zone that does not exist. A time the clock skips
 * in spring lands an hour later; one it shows twice in autumn is the first.
 */
export function toUtc(local: string, zone: string): Date | undefined {
	const match = LOCAL.exec(local)
	if (!match)
		return undefined
	const [year, month, day, hour, minute] = match.slice(1).map(Number)
	const wall = Date.UTC(year!, month! - 1, day!, hour!, minute!)
	if (new Date(wall).getUTCDate() !== day || new Date(wall).getUTCMonth() !== month! - 1 || hour! > 23 || minute! > 59)
		return undefined
	try {
		// The zone's offset a day before and a day after: the two it can have around a clock change.
		const instants = [wall - DAY_MS, wall + DAY_MS].map(near => wall - (shown(near, zone) - near))
		const exact = instants.filter(instant => shown(instant, zone) === wall)
		// Shown twice: the first. Skipped: the offset from before the change, which is an hour later on the clock.
		return new Date(exact.length > 0
			? Math.min(...exact)
			: instants[0]!)
	}
	catch {
		return undefined
	}
}

/** An instant on a zone's clock, as `YYYY-MM-DDTHH:MM`. */
export function toLocal(at: Date | string, zone: string): string {
	return new Date(shown(new Date(at).getTime(), zone)).toISOString().slice(0, 16)
}

/** `Sunday 6 December 2026` in Berlin, the fleet's own clock. */
export function todayInBerlin(now = new Date()): string {
	return new Intl.DateTimeFormat('en-GB', {
		weekday: 'long',
		day: 'numeric',
		month: 'long',
		year: 'numeric',
		timeZone: 'Europe/Berlin',
	}).format(now).replace(',', '')
}

const zoneSchema = z.object({
	timezone: z.string().min(1),
})

/** The IANA time zone at a position, from Open-Meteo. */
export async function zoneAt({ lat, lon }: Point): Promise<string> {
	// Two decimals are about a kilometre: zones do not change on that scale often enough to matter.
	const at = `${lat.toFixed(2)},${lon.toFixed(2)}`
	return lookups.cached('open-meteo', `zone:${at}`, 30 * DAY_MS, async () => {
		const res = await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${lat.toFixed(2)}&longitude=${lon.toFixed(2)}&timezone=auto&forecast_days=1&daily=sunrise`, {
			signal: AbortSignal.timeout(15_000),
		})
		if (!res.ok)
			throw httpFailure('open-meteo', res.status, `Open-Meteo request failed (${res.status})`)
		const answer = zoneSchema.safeParse(await res.json().catch(() => undefined))
		// Checked before it is stored: a zone the runtime does not know would break every conversion.
		if (!answer.success || !toUtc('2000-01-01T00:00', answer.data.timezone))
			throw new LookupError('upstream-invalid', 'open-meteo', 'Open-Meteo gave no usable time zone')
		return answer.data.timezone
	})
}
