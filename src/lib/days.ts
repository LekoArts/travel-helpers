const DAY_MS = 86_400_000

/**
 * The dates from first to last, both included, at most `max`. A last date
 * before the first, or a date that cannot be read, gives no dates.
 */
export function daysBetween(startDate: string, endDate: string, max = 60): string[] {
	const days: string[] = []
	for (let day = Date.parse(`${startDate}T00:00:00Z`); day <= Date.parse(`${endDate}T00:00:00Z`) && days.length < max; day += DAY_MS)
		days.push(new Date(day).toISOString().slice(0, 10))
	return days
}
