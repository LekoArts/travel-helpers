import { z } from 'zod'
import { DAY_MS } from '../cache'
import { cachedJson, cachedJsonOrNull } from './lookup'

const PROVIDER = 'wikipedia'
const MAX_AGE_MS = 7 * DAY_MS

/** What Wikipedia's opensearch returns: the query, then titles, descriptions and urls. */
export const searchSchema = z.tuple([
	z.string(),
	z.array(z.string()),
	z.array(z.string()),
	z.array(z.string()),
])

const imageSchema = z.object({
	source: z.string().min(1),
	width: z.number(),
	height: z.number(),
})

/** The part of a page summary the image tool needs. */
export const summarySchema = z.object({
	originalimage: imageSchema.optional(),
	thumbnail: imageSchema.optional(),
	title: z.string(),
	description: z.string().optional(),
})

/** The canonical title for a search, or null when Wikipedia has no article for it. */
export async function searchWikipedia(query: string): Promise<string | null> {
	const url = new URL('https://en.wikipedia.org/w/api.php')
	url.searchParams.set('action', 'opensearch')
	url.searchParams.set('search', query)
	url.searchParams.set('limit', '1')
	url.searchParams.set('format', 'json')

	const { data } = await cachedJson({
		provider: PROVIDER,
		key: `v2:search:${query}`,
		maxAgeMs: MAX_AGE_MS,
		url,
		schema: searchSchema,
	})
	return data[1][0] ?? null
}

/** The highest-resolution lead image of an article, or null when it has none. */
export async function getWikipediaImage(title: string): Promise<string | null> {
	const direct = await summaryOf(title)
	if (direct !== 'missing')
		return direct.originalimage?.source ?? null

	const canonical = await searchWikipedia(title)
	if (!canonical)
		throw new Error(`No Wikipedia article found for "${title}"`)

	const found = await summaryOf(canonical)
	if (found === 'missing')
		throw new Error(`Failed to fetch Wikipedia summary for "${canonical}" (found via search)`)
	return found.originalimage?.source ?? null
}

async function summaryOf(articleTitle: string): Promise<z.infer<typeof summarySchema> | 'missing'> {
	const encoded = encodeURIComponent(articleTitle.replace(/ /g, '_'))
	const { data } = await cachedJsonOrNull({
		provider: PROVIDER,
		key: `v2:summary:${articleTitle}`,
		maxAgeMs: MAX_AGE_MS,
		url: `https://en.wikipedia.org/api/rest_v1/page/summary/${encoded}`,
		schema: summarySchema,
	})
	return data ?? 'missing'
}
