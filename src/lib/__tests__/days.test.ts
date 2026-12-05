import { describe, expect, it } from 'vitest'
import { daysBetween } from '../days'

describe('daysBetween', () => {
	it('includes both ends', () => {
		expect(daysBetween('2026-12-30', '2027-01-02')).toEqual([
			'2026-12-30',
			'2026-12-31',
			'2027-01-01',
			'2027-01-02',
		])
	})

	it('counts the leap day', () => {
		expect(daysBetween('2028-02-28', '2028-03-01')).toEqual(['2028-02-28', '2028-02-29', '2028-03-01'])
	})

	it('gives nothing when the end is before the start', () => {
		expect(daysBetween('2026-12-05', '2026-12-04')).toEqual([])
	})

	it('stops at the cap', () => {
		expect(daysBetween('2026-01-01', '2026-01-31', 10)).toHaveLength(10)
	})
})
