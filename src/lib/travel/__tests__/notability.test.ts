import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LookupError } from '../../cache'
import { sitelinks, sitelinksSchema, toCounts } from '../notability'

vi.mock('../../db', async () => {
	const { createClient } = await import('@libsql/client')
	return {
		database: createClient({ url: ':memory:' }),
	}
})

function binding(id: string, links: number) {
	return {
		item: { type: 'uri', value: `http://www.wikidata.org/entity/${id}` },
		links: {
			datatype: 'http://www.w3.org/2001/XMLSchema#integer',
			type: 'literal',
			value: String(links),
		},
	}
}
/** The shape of a live answer, read on 2026-12-04. */
function answer(...bindings: unknown[]) {
	return {
		head: {
			vars: ['item', 'links'],
		},
		results: { bindings },
	}
}
/** An id no other test asked about: the answers are stored for the length of the file. */
let next = 1000
const fresh = () => `Q${next++}`

describe('sitelinks', () => {
	let fetched: ReturnType<typeof vi.fn<(url: URL, init: RequestInit) => Promise<Response>>>
	const answers = (body: unknown, status = 200) => fetched.mockImplementation(async () => new Response(JSON.stringify(body), { status }))

	beforeEach(() => {
		fetched = vi.fn()
		vi.stubGlobal('fetch', fetched)
	})
	afterEach(() => vi.unstubAllGlobals())

	it('reads the count of each entry, and has none for an entry Wikidata leaves out', () => {
		expect(toCounts(sitelinksSchema.parse(answer(binding('Q64', 335), binding('Q215003', 57))))).toEqual({ Q64: 335, Q215003: 57 })
	})

	it('asks for all entries in one query, says who is asking, and answers the same set from the stored answer', async () => {
		const [a, b, unknown] = [
			fresh(),
			fresh(),
			fresh(),
		]
		answers(answer(binding(a, 120), binding(b, 3)))

		// Asked in another order, and twice over: still the same question.
		expect(await sitelinks([b, a, unknown, a])).toEqual({ [a]: 120, [b]: 3 })
		expect(await sitelinks([unknown, a, b])).toEqual({ [a]: 120, [b]: 3 })

		expect(fetched).toHaveBeenCalledTimes(1)
		const [url, init] = fetched.mock.calls[0]!
		expect(url.origin + url.pathname).toBe('https://query.wikidata.org/sparql')
		expect(url.searchParams.get('query')).toContain(`VALUES ?item { wd:${a} wd:${b} wd:${unknown} }`)
		expect(url.searchParams.get('query')).toContain('wikibase:sitelinks')
		expect(new Headers(init.headers).get('User-Agent')).toMatch(/^travel-helpers \(personal; /)
	})

	it('asks nothing for no entries, and never puts something that is not an entry into the query', async () => {
		expect(await sitelinks([])).toEqual({})
		expect(await sitelinks([
			'Q1 } DROP',
			'q5',
			'Category:Lisbon',
			'',
		])).toEqual({})

		expect(fetched).not.toHaveBeenCalled()
	})

	it('puts at most fifty entries in one query', async () => {
		const ids = Array.from({ length: 51 }, fresh)
		answers(answer())

		await sitelinks(ids)

		expect(fetched).toHaveBeenCalledTimes(2)
		expect(fetched.mock.calls.map(([url]) => url.searchParams.get('query')!.match(/wd:Q\d+/g)!.length)).toEqual([50, 1])
	})

	it.each([
		[
			'no bindings',
			{ results: {} },
		],
		[
			'a count that is not a number',
			answer({
				item: { value: 'http://www.wikidata.org/entity/Q1' },
				links: { value: 'many' },
			}),
		],
		['text that is not JSON', undefined],
	])('refuses a malformed answer and stores nothing: %s', async (_, body) => {
		const id = fresh()
		fetched.mockImplementation(async () => new Response(body === undefined
			? '<html>'
			: JSON.stringify(body)))

		await expect(sitelinks([id])).rejects.toMatchObject({ kind: 'upstream-invalid', provider: 'wikidata' })

		// Nothing was stored: the next question goes out again.
		answers(answer(binding(id, 9)))
		expect(await sitelinks([id])).toEqual({ [id]: 9 })
	})

	it('names a busy Wikidata as one to try again later', async () => {
		answers('busy', 503)

		const failure = await sitelinks([
			fresh(),
		]).catch((error: unknown) => error)

		expect(failure).toBeInstanceOf(LookupError)
		expect(failure).toMatchObject({ kind: 'transient' })
	})
})
