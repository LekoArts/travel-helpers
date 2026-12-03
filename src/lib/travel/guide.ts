import { z } from 'zod'
import { DAY_MS, lookups } from '../cache'

/** A travel guide from Wikivoyage, cut into its sections. */
export interface Guide {
	title: string
	url: string
	intro: string
	sections: { heading: string, text: string }[]
	source: string
	retrievedAt: string
}

const SOURCE = 'Wikivoyage, CC BY-SA 4.0'
/** Wikimedia asks every client to say who it is. */
const USER_AGENT = 'travel-helpers/0.1 (https://github.com/LekoArts/travel-helpers)'

/** What is read from a Wikivoyage answer. Checked before an answer is stored. */
export const answerSchema = z.object({
	error: z.never().optional(),
	query: z.object({
		pages: z.record(z.string(), z.object({
			title: z.string().optional(),
			extract: z.string().optional(),
		})),
	}),
})

/**
 * Cut a plain-text guide at its top-level headings (`== See ==`). Deeper
 * headings stay inside their section as a line of their own.
 */
export function toSections(extract: string): Pick<Guide, 'intro' | 'sections'> {
	const [intro, ...rest] = extract.split(/^== ([^=].*?) ==$/m)
	const sections: Guide['sections'] = []
	for (let i = 0; i < rest.length; i += 2) {
		const text = rest[i + 1].replace(/^=+ (.*?) =+$/gm, '$1:').replace(/\n{3,}/g, '\n\n').trim()
		if (text) {
			sections.push({
				heading: rest[i].trim(),
				text,
			})
		}
	}
	return {
		intro: intro.trim(),
		sections,
	}
}

/** The Wikivoyage guide to a place, or nothing when there is none under that name. */
export async function getGuide(place: string): Promise<Guide | undefined> {
	const url = new URL('https://en.wikivoyage.org/w/api.php')
	url.searchParams.set('action', 'query')
	url.searchParams.set('prop', 'extracts')
	url.searchParams.set('explaintext', '1')
	url.searchParams.set('redirects', '1')
	url.searchParams.set('format', 'json')
	url.searchParams.set('titles', place.trim())
	const { page, retrievedAt } = await lookups.cached('wikivoyage', url.toString(), 7 * DAY_MS, async () => {
		const res = await fetch(url, {
			headers: { 'User-Agent': USER_AGENT },
			signal: AbortSignal.timeout(15_000),
		})
		if (!res.ok)
			throw new Error(`Wikivoyage request failed (${res.status})`)
		// Wikimedia reports its own failures with a 200.
		const body = answerSchema.safeParse(await res.json())
		if (!body.success)
			throw new Error('Wikivoyage could not answer')
		return {
			page: Object.values(body.data.query.pages)[0],
			retrievedAt: new Date().toISOString(),
		}
	})
	if (!page?.title || !page.extract)
		return undefined
	return {
		title: page.title,
		url: `https://en.wikivoyage.org/wiki/${encodeURIComponent(page.title.replaceAll(' ', '_'))}`,
		...toSections(page.extract),
		source: SOURCE,
		retrievedAt,
	}
}
