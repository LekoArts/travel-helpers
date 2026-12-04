/** A name without accents, case or punctuation. */
export const plain = (name: string): string => name.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()

/**
 * The same place by name: equal once accents, case and punctuation are gone,
 * or one name holding the other whole. A single word inside a longer name is
 * not enough: "Museu" is not "Museu Nacional do Azulejo".
 */
export function sameName(a: string, b: string): boolean {
	const [x, y] = [
		plain(a),
		plain(b),
	]
	if (!x || !y)
		return false
	if (x === y)
		return true
	const [short, long] = x.length < y.length
		? [x, y]
		: [y, x]
	return short.length >= 5 && short.includes(' ') && ` ${long} `.includes(` ${short} `)
}

/**
 * The names one written name may stand for. The fleet writes a place as
 * "Dom Pedro IV Square (Praça Dom Pedro IV)": the whole, the part before the
 * brackets and the part inside them.
 */
export function namesIn(name: string): string[] {
	const inside = name.match(/\(([^()]+)\)/)?.[1]
	return [
		name,
		name.replace(/\([^()]*\)/g, ' '),
		...(inside
			? [inside]
			: []),
	]
}
