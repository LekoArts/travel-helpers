import type { Minutes } from '../order'
import type { Stop } from '../plan'
import { describe, expect, it } from 'vitest'
import { shorterOrder } from '../order'

/** Stops along a line, `x` hundred metres from its start. A minute for each hundred metres. */
function line(xs: (number | null)[], over: Record<number, Partial<Stop>> = {}): { stops: Stop[], minutes: Minutes } {
	const stops = xs.map((x, i): Stop => ({
		name: `S${i}`,
		kind: 'sight',
		start: '10:00',
		end: '11:00',
		lat: x === null
			? null
			: 38.7,
		lon: x === null
			? null
			: -9.1 + x / 1000,
		arriveBy: i === 0
			? null
			: 'walk',
		fixed: false,
		note: '',
		openingHours: null,
		hoursSource: 'none',
		...over[i],
	}))
	return {
		stops,
		minutes: xs.map(a => xs.map(b => a === null || b === null
			? null
			: Math.abs(a - b))),
	}
}

describe('shorterOrder', () => {
	it('uncrosses a route that goes back and forth', () => {
		const { stops, minutes } = line([0, 10, 1, 11, 2, 12])
		expect(shorterOrder(stops, minutes)).toEqual([0, 2, 4, 1, 3, 5])
	})

	it('keeps a booked stop where it is, though moving it would be shorter, and sorts after it', () => {
		const { stops, minutes } = line([0, 10, 1, 11, 2], {
			2: { fixed: true },
		})
		expect(shorterOrder(stops, minutes)).toEqual([0, 1, 2, 4, 3])
		// Without the booking the same day is sorted through.
		expect(shorterOrder(line([0, 10, 1, 11, 2]).stops, minutes)).toEqual([0, 2, 4, 1, 3])
	})

	it('keeps a meal at its place in the day', () => {
		const { stops, minutes } = line([0, 10, 1, 11, 2], {
			2: { kind: 'meal' },
		})
		expect(shorterOrder(stops, minutes)).toEqual([0, 1, 2, 4, 3])
	})

	it('suggests nothing when the order as planned is the shortest', () => {
		const { stops, minutes } = line([0, 1, 2, 3])
		expect(shorterOrder(stops, minutes)).toBeUndefined()
	})

	it('suggests nothing for one stop, or two', () => {
		expect(shorterOrder(line([0]).stops, line([0]).minutes)).toBeUndefined()
		expect(shorterOrder(line([5, 0]).stops, line([5, 0]).minutes)).toBeUndefined()
	})

	it('suggests nothing without measured ways', () => {
		const { stops } = line([0, 10, 1, 11])
		expect(shorterOrder(stops, undefined)).toBeUndefined()
		expect(shorterOrder(stops, stops.map(() => stops.map(() => null)))).toBeUndefined()
	})

	it('leaves a stop without a position where it is', () => {
		const { stops, minutes } = line([0, 10, 1, null, 20, 30, 21])
		const order = shorterOrder(stops, minutes)!
		expect(order[3]).toBe(3)
		expect([
			...order.slice(0, 3),
		].sort()).toEqual([0, 1, 2])
	})

	it('names every stop once', () => {
		const { stops, minutes } = line([0, 7, 3, 12, 1, 9, 4])
		const order = shorterOrder(stops, minutes)!
		expect([...order].sort((a, b) => a - b)).toEqual([0, 1, 2, 3, 4, 5, 6])
	})
})
