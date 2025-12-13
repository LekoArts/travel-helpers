import { describe, expect, it } from 'vitest'
import { filterGlobalHolidays, filterLocalGermanHolidays } from '../holidays'
import { GERMAN_HOLIDAYS, GLOBAL_HOLIDAYS } from './__fixtures__/holidays'

describe('getGlobalHolidays', () => {
	it('filters only global holidays', () => {
		const result = filterGlobalHolidays(GLOBAL_HOLIDAYS)
		expect(result).toHaveLength(1)
		expect(result[0].name).toBe('New Year\'s Day')
		expect(result[0].global).toBe(true)
	})

	it('excludes regional holidays', () => {
		const result = filterGlobalHolidays(GLOBAL_HOLIDAYS)
		expect(result.every(h => h.global === true)).toBe(true)
		expect(result.find(h => h.name === 'Epiphany')).toBeUndefined()
	})

	it('returns empty array when no global holidays exist', () => {
		const noGlobal = GLOBAL_HOLIDAYS.map(h => ({ ...h, global: false }))
		expect(filterGlobalHolidays(noGlobal)).toEqual([])
	})

	it('returns empty array for empty input', () => {
		expect(filterGlobalHolidays([])).toEqual([])
	})
})

describe('getLocalGermanHolidays', () => {
	const holidays = GERMAN_HOLIDAYS.feiertage

	it('returns nationwide holidays for any state', () => {
		const result = filterLocalGermanHolidays(holidays, 'be')
		expect(result.find(h => h.fname === 'Neujahr')).toBeDefined()
	})

	it('includes state-specific holidays', () => {
		const result = filterLocalGermanHolidays(holidays, 'bw')
		expect(result).toHaveLength(2)
		expect(result.find(h => h.fname === 'Heilige Drei Könige')).toBeDefined()
	})

	it('returns empty array for empty input', () => {
		expect(filterLocalGermanHolidays([], 'bw')).toEqual([])
	})
})
