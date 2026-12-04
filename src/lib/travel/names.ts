/** A name without accents, case or punctuation. */
export const plain = (name: string): string => name.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()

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

/**
 * Whether a place written one way is the place a source calls by `known`:
 * the names are equal once accents, case and punctuation are gone. A longer
 * name that holds the other is another place: the café named after the
 * museum it stands in is not the museum, and its hours are not the museum's.
 */
export function isNamed(written: string, known: string): boolean {
	const theirs = plain(known)
	return theirs !== '' && namesIn(written).some(mine => plain(mine) === theirs)
}
