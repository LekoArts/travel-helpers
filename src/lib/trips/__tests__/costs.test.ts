import type { Cost } from '../costs'
import { describe, expect, it } from 'vitest'
import { addUp } from '../costs'

function cost(label: string, category: Cost['category'], amount: number, currency = 'EUR', times = 1, estimate = false): Cost {
	return {
		label,
		category,
		amount,
		currency,
		times,
		estimate,
	}
}

describe('addUp', () => {
	it('adds up per category, person and day, in the asked currency', () => {
		const sum = addUp([
			cost('Hotel', 'stay', 120, 'EUR', 3),
			cost('Train', 'getting there', 89.9),
			cost('Dinners', 'food', 9000, 'JPY', 3, true),
		], {
			currency: 'EUR',
			travelers: 2,
			days: 4,
			unitsPerEuro: { JPY: 180 },
		})

		expect(sum).toEqual({
			currency: 'EUR',
			total: 599.9,
			estimated: 150,
			perPerson: 299.95,
			perDay: 149.98,
			byCategory: { 'getting there': 89.9, 'stay': 360, 'food': 150 },
			lines: [
				{
					label: 'Hotel',
					category: 'stay',
					total: 360,
					estimate: false,
				},
				{
					label: 'Dinners',
					category: 'food',
					total: 150,
					estimate: true,
				},
				{
					label: 'Train',
					category: 'getting there',
					total: 89.9,
					estimate: false,
				},
			],
		})
	})

	it('gives the sum in a currency other than the euro', () => {
		const sum = addUp([
			cost('Hotel', 'stay', 100),
			cost('Ramen', 'food', 1800, 'jpy'),
		], {
			currency: 'jpy',
			travelers: 1,
			days: 1,
			unitsPerEuro: { JPY: 180 },
		})

		expect(sum.currency).toBe('JPY')
		expect(sum.total).toBe(19800)
	})

	it('does not lose cents to rounding each line', () => {
		const sum = addUp(Array.from({ length: 3 }, (_, i) => cost(`Coffee ${i}`, 'food', 0.333)), {
			currency: 'EUR',
			travelers: 1,
			days: 1,
			unitsPerEuro: {},
		})

		expect(sum.total).toBe(1)
	})

	it('refuses a currency it has no rate for instead of counting it as euros', () => {
		expect(() => addUp([
			cost('Taxi', 'getting around', 500, 'THB'),
		], {
			currency: 'EUR',
			travelers: 1,
			days: 1,
			unitsPerEuro: {},
		})).toThrow('No exchange rate for THB')
	})
})
