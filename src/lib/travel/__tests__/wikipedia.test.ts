import { beforeEach, describe, expect, it, vi } from 'vitest'
import { getWikipediaImage, searchWikipedia } from '../wikipedia'
import { OPENSEARCH_EIFFEL, OPENSEARCH_NOTHING, SUMMARY_EIFFEL, SUMMARY_WITHOUT_IMAGE } from './__fixtures__/wikipedia'

vi.mock('../../db', async () => {
	const { createClient } = await import('@libsql/client')
	return {
		database: createClient({ url: ':memory:' }),
	}
})

let summaryAnswers: Record<string, unknown>
let fetchMock: ReturnType<typeof vi.fn>

beforeEach(() => {
	summaryAnswers = {}
	fetchMock = vi.fn(async (input: string | URL) => {
		const url = new URL(String(input))
		if (url.pathname.endsWith('/w/api.php')) {
			return Response.json(url.searchParams.get('search')?.startsWith('eiffel tower')
				? OPENSEARCH_EIFFEL
				: OPENSEARCH_NOTHING)
		}
		const title = decodeURIComponent(url.pathname.split('/').at(-1) ?? '')
		return summaryAnswers[title]
			? Response.json(summaryAnswers[title])
			: new Response('not found', { status: 404 })
	})
	vi.stubGlobal('fetch', fetchMock)
})

describe('searchWikipedia', () => {
	it('returns the canonical title for a query', async () => {
		expect(await searchWikipedia('eiffel tower')).toBe('Eiffel Tower')
	})

	it('returns null when no article matches', async () => {
		expect(await searchWikipedia('xyz nonexistent article')).toBeNull()
	})
})

describe('getWikipediaImage', () => {
	it('returns the original image of a direct article', async () => {
		summaryAnswers.Eiffel_Tower = SUMMARY_EIFFEL

		expect(await getWikipediaImage('Eiffel Tower')).toContain('Tour_Eiffel')
	})

	it('searches for the canonical title when the direct title is unknown', async () => {
		summaryAnswers.Eiffel_Tower = SUMMARY_EIFFEL

		expect(await getWikipediaImage('eiffel tower for image')).toContain('Tour_Eiffel')
		expect(fetchMock.mock.calls.map(([url]) => new URL(String(url)).pathname))
			.toContain('/w/api.php')
	})

	it('returns null when the article has no lead image', async () => {
		summaryAnswers.No_image = SUMMARY_WITHOUT_IMAGE

		expect(await getWikipediaImage('No image')).toBeNull()
	})

	it('says so when neither the title nor a search finds an article', async () => {
		await expect(getWikipediaImage('xyz nonexistent article')).rejects.toThrow('No Wikipedia article found')
	})
})
