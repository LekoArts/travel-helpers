import { z } from 'zod'
import { DAY_MS, httpFailure, LookupError, lookups } from '../cache'
import { contactAgent } from './transit'

/** How many entries one question to Wikidata holds. */
const MAX_IDS = 50
const ID = /^Q\d+$/

/** The fields read from a Wikidata query answer, read from a live one on 2026-12-04. */
export const sitelinksSchema = z.object({
	results: z.object({
		bindings: z.array(z.object({
			item: z.object({
				value: z.string(),
			}),
			links: z.object({
				value: z.string().regex(/^\d+$/),
			}),
		})),
	}),
})

/** The count per entry from a Wikidata answer. An entry the answer leaves out has no count. */
export function toCounts(answer: z.infer<typeof sitelinksSchema>): Record<string, number> {
	const counts: Record<string, number> = {}
	for (const { item, links } of answer.results.bindings) {
		const id = item.value.slice(item.value.lastIndexOf('/') + 1)
		if (ID.test(id))
			counts[id] = Number(links.value)
	}
	return counts
}

async function ask(ids: string[]): Promise<Record<string, number>> {
	return lookups.cached('wikidata', ids.join(','), 30 * DAY_MS, async () => {
		const url = new URL('https://query.wikidata.org/sparql')
		url.searchParams.set('query', `SELECT ?item ?links WHERE { VALUES ?item { ${ids.map(id => `wd:${id}`).join(' ')} } ?item wikibase:sitelinks ?links }`)
		const res = await fetch(url, {
			headers: {
				'Accept': 'application/sparql-results+json',
				'User-Agent': contactAgent(),
			},
			signal: AbortSignal.timeout(15_000),
		})
		if (!res.ok)
			throw httpFailure('wikidata', res.status, `Wikidata request failed (${res.status})`)
		// Checked before it is stored. Only the counts are kept.
		const body = sitelinksSchema.safeParse(await res.json().catch(() => undefined))
		if (!body.success)
			throw new LookupError('upstream-invalid', 'wikidata', 'Wikidata gave an answer that cannot be read')
		return toCounts(body.data)
	})
}

/**
 * How many Wikipedia language editions and sister projects write about each
 * Wikidata entry: a free, steady sign of how well known a place is. An id
 * that is not one, or that Wikidata does not know, has no count.
 */
export async function sitelinks(ids: string[]): Promise<Record<string, number>> {
	// Sorted, so the same places asked in another order are the same question.
	const wanted = [
		...new Set(ids.filter(id => ID.test(id))),
	].sort()
	const counts: Record<string, number> = {}
	for (let start = 0; start < wanted.length; start += MAX_IDS)
		Object.assign(counts, await ask(wanted.slice(start, start + MAX_IDS)))
	return counts
}
