import type { Stop } from './plan'

/** Minutes on foot from one stop to another, by where each stands in the day. Null where a way was not measured. */
export type Minutes = (number | null)[][]

/**
 * Stops that stay where they are in a day: what is booked, what has its hour
 * for a reason other than the way (a meal, the hotel, work, a journey), and
 * what has no position to measure from.
 */
function stays(stop: Stop): boolean {
	return stop.fixed || !['sight', 'activity', 'rest'].includes(stop.kind) || stop.lat === null || stop.lon === null
}

/**
 * A shorter order for a day's stops, as their places in the day (`[0, 2, 1, 3]`),
 * or nothing when the order as planned is already the shortest found or a
 * way that would be needed was not measured.
 *
 * Booked stops and the others that `stays` names keep their place. The stops
 * between two of them are put in order by going to the nearest one next, and
 * then by turning a stretch around wherever that shortens the way (2-opt).
 * `minutes[i][j]` is the measured way from the day's stop `i` to its stop
 * `j`. A suggestion and no more: it knows nothing of opening hours or of
 * what the travelers want first.
 */
export function shorterOrder(stops: Stop[], minutes: Minutes | undefined): number[] | undefined {
	if (!minutes || stops.length < 3)
		return undefined
	const way = (from: number, to: number): number | null => minutes[from]?.[to] ?? null
	/** The length of a walk through the stops in this order, or nothing when a way on it is not measured. */
	const length = (order: number[]): number | undefined => {
		let total = 0
		for (let i = 1; i < order.length; i++) {
			// Past a stop without a position nothing is measured, and nothing changes there either.
			if (stops[order[i - 1]!]!.lat === null || stops[order[i]!]!.lat === null)
				continue
			const leg = way(order[i - 1]!, order[i]!)
			if (leg === null)
				return undefined
			total += leg
		}
		return total
	}

	const planned = stops.map((_, i) => i)
	const before = length(planned)
	if (before === undefined)
		return undefined

	const order = [...planned]
	for (let start = 0; start < stops.length;) {
		if (stays(stops[start]!)) {
			start++
			continue
		}
		let end = start
		while (end + 1 < stops.length && !stays(stops[end + 1]!))
			end++
		// A stop without a position on either side is no end to measure to: the stretch is sorted as if it stood at the day's end.
		const anchor = (i: number): number | undefined => stops[i] && stops[i].lat !== null && stops[i].lon !== null
			? i
			: undefined
		const stretch = sorted(planned.slice(start, end + 1), anchor(start - 1), anchor(end + 1), way)
		if (!stretch)
			return undefined
		order.splice(start, stretch.length, ...stretch)
		start = end + 1
	}

	const after = length(order)
	return after !== undefined && after < before
		? order
		: undefined
}

/**
 * The stops of one stretch in a short order between the stop before it and
 * the stop after it, either of which may be missing at the ends of a day.
 * Without a stop before, the stretch starts where it was planned to start.
 */
function sorted(stretch: number[], from: number | undefined, to: number | undefined, way: (from: number, to: number) => number | null): number[] | undefined {
	const left = [...stretch]
	const order: number[] = []
	let at = from ?? left.shift()!
	if (from === undefined)
		order.push(at)
	while (left.length > 0) {
		let nearest = -1
		let least = Infinity
		for (const [i, stop] of left.entries()) {
			const leg = way(at, stop)
			if (leg === null)
				return undefined
			if (leg < least) {
				least = leg
				nearest = i
			}
		}
		at = left.splice(nearest, 1)[0]!
		order.push(at)
	}

	const length = (candidate: number[]): number | undefined => {
		const path = [
			...(from === undefined
				? []
				: [from]),
			...candidate,
			...(to === undefined
				? []
				: [to]),
		]
		let total = 0
		for (let i = 1; i < path.length; i++) {
			const leg = way(path[i - 1]!, path[i]!)
			if (leg === null)
				return undefined
			total += leg
		}
		return total
	}
	// Without a stop before, the first of the stretch is where the day starts, and stays first.
	const first = from === undefined
		? 1
		: 0
	let best = order
	let shortest = length(best)
	if (shortest === undefined)
		return undefined
	for (let improved = true; improved;) {
		improved = false
		for (let i = first; i < best.length - 1; i++) {
			for (let j = i + 1; j < best.length; j++) {
				const turned = [
					...best.slice(0, i),
					...best.slice(i, j + 1).reverse(),
					...best.slice(j + 1),
				]
				const total = length(turned)
				if (total !== undefined && total < shortest) {
					best = turned
					shortest = total
					improved = true
				}
			}
		}
	}
	return best
}
