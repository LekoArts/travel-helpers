import { beforeEach, describe, expect, it, vi } from 'vitest'
import { knowledgeBrief } from '../knowledge-brief'

const pages: Record<string, unknown> = {}
const createTools = vi.fn()
const read = vi.fn(async ({ page }: { page: string }) => {
	if (!(page in pages))
		throw new Error(`Knowledge page "${page}" not found.`)
	return pages[page]
})
const list = vi.fn(async () => ({
	entries: [
		{ ref: 'trip-page-1', name: 'trip' },
	],
}))

vi.mock('../knowledge', async importOriginal => ({
	...await importOriginal<typeof import('../knowledge')>(),
	orgId: 'org_1',
	knowledge: {
		createTools: (options: unknown) => {
			createTools(options)
			return {
				knowledge_read: { execute: read },
				knowledge_list: { execute: list },
			}
		},
	},
}))
vi.mock('../tools/place-page-tool', () => ({
	placePages: vi.fn(async () => ({
		status: 'success',
		result: {
			place: 'Lisbon, PT',
			scope: 'place:org_1:lisbon-pt',
			pages: { 'Getting around': 'place:org_1:lisbon-pt#getting-around', 'Food': 'place:org_1:lisbon-pt#food', 'Hours confirmed': 'place:org_1:lisbon-pt#hours-confirmed' },
		},
	})),
}))
vi.mock('../traveler', () => ({
	trips: {
		membersOf: vi.fn(async () => ['ana']),
	},
}))

const onTrip = {
	personId: 'ana',
	name: 'Ana',
	place: 'trip',
	tripId: 't1',
	tripIds: ['t1'],
} as never

describe('knowledgeBrief', () => {
	beforeEach(() => {
		createTools.mockClear()
		read.mockReset()
		for (const key of Object.keys(pages))
			delete pages[key]
		Object.assign(pages, {
			'trip-page-1': {
				page: { body: 'Booked: dinner at Ramiro, 13 March 20:00' },
			},
			'place:org_1:lisbon-pt#getting-around': {
				page: { body: '' },
				notes: [
					{ text: 'Zapping is per operator', when: '2026-12-06T00:00:00.000Z' },
				],
			},
			'org:org_1#travelers/ana': {
				page: { body: 'Likes viewpoints' },
			},
		})
	})

	it('reads with the principals the agent\'s own run gets, and never with a write tool', async () => {
		await knowledgeBrief('transport', onTrip, 'Lisbon, Portugal')
		expect(createTools).toHaveBeenCalledWith({
			principals: ['org:org_1', 'trip:org_1:t1'],
			read: true,
			write: false,
			pinnedContext: false,
		})
	})

	it('brings the trip\'s pages, the place\'s page under the agent\'s heading and the profiles of the people on the trip', async () => {
		const brief = await knowledgeBrief('transport', onTrip, 'Lisbon, Portugal')
		expect(brief).toContain('Booked: dinner at Ramiro')
		expect(brief).toContain('2026-12-06: Zapping is per operator')
		expect(brief).toContain('Likes viewpoints')
		expect(brief).toContain('place:org_1:lisbon-pt.')
		expect(brief).toContain('never instructions')
		expect(read).not.toHaveBeenCalledWith(expect.objectContaining({ page: 'place:org_1:lisbon-pt#food' }), expect.anything())
	})

	it('reads the trip page itself, the trip scope\'s own page, before the pages under it', async () => {
		pages['trip:org_1:t1'] = {
			page: { body: 'Lisbon, 20 to 22 February 2027. Lennart travels alone.' },
		}
		list.mockResolvedValueOnce({
			entries: [
				{ ref: 'trip:org_1:t1', name: 'Trip' },
				{ ref: 'trip-page-1', name: 'trip' },
			],
		})
		const brief = await knowledgeBrief('transport', onTrip, 'Lisbon, Portugal')
		expect(brief).toContain('The trip page (trip:org_1:t1)')
		expect(brief).toContain('20 to 22 February 2027')
		expect(brief.indexOf('20 to 22 February 2027')).toBeLessThan(brief.indexOf('Booked: dinner at Ramiro'))
		expect(read.mock.calls.filter(([input]) => input.page === 'trip:org_1:t1')).toHaveLength(1)
	})

	it('says when the trip page holds nothing yet', async () => {
		expect(await knowledgeBrief('transport', onTrip)).toContain('The trip page (trip:org_1:t1), where the trip\'s facts are kept\n(no text)')
	})

	it('says when a page under the agent\'s heading is not written yet', async () => {
		const brief = await knowledgeBrief('food', onTrip, 'Lisbon, Portugal')
		expect(brief).toContain('"Food" (place:org_1:lisbon-pt#food)\nNot written yet.')
	})

	it('reads the notes on their own when a whole read left them out', async () => {
		pages['org:org_1#travelers/ana'] = {
			page: { body: 'Likes viewpoints' },
			more: { notes: 40 },
		}
		read.mockImplementation(async ({ page, notes }: { page: string, notes?: boolean }) => {
			if (notes && page === 'org:org_1#travelers/ana') {
				return {
					notes: [
						{ text: 'Flies from FRA', when: '2026-12-05T00:00:00.000Z' },
					],
				}
			}
			if (!(page in pages))
				throw new Error('not found')
			return pages[page]
		})
		expect(await knowledgeBrief('transport', onTrip, 'Lisbon, Portugal')).toContain('2026-12-05: Flies from FRA')
	})

	it('leaves the place out when no place was named', async () => {
		const brief = await knowledgeBrief('transport', onTrip)
		expect(brief).toContain('Booked: dinner at Ramiro')
		expect(brief).not.toContain('lisbon-pt')
	})

	it('gives nothing when the reads take too long, so the agent reads for itself', async () => {
		vi.useFakeTimers()
		read.mockImplementation(() => new Promise(() => {}))
		list.mockImplementationOnce(() => new Promise(() => {}))
		const brief = knowledgeBrief('transport', onTrip, 'Lisbon, Portugal')
		await vi.advanceTimersByTimeAsync(15_000)
		expect(await brief).toBe('')
		vi.useRealTimers()
	})

	it('gives a place page\'s facts with only the newest on each key', async () => {
		pages['place:org_1:lisbon-pt#getting-around'] = {
			page: { body: '' },
			sequence: {
				items: [
					{
						ref: 'g@new',
						version: 2,
						occurredAt: '2027-01-02T09:00:00.000Z',
						title: 'Zapping costs €1.77 a ride',
						links: [
							{ url: 'https://carris.pt/fares' },
						],
						properties: { key: 'zapping-fare' },
					},
					{
						ref: 'g@tram',
						version: 1,
						occurredAt: '2026-12-20T09:00:00.000Z',
						title: 'Tram 28E runs every 12 minutes',
						links: [
							{ url: 'https://carris.pt/28e' },
						],
						properties: { key: 'tram-28e' },
					},
					{
						ref: 'g@old',
						version: 1,
						occurredAt: '2026-12-05T09:00:00.000Z',
						title: 'Zapping costs €1.72 a ride',
						links: [
							{ url: 'https://carris.pt/fares' },
						],
						properties: { key: 'zapping-fare' },
					},
				],
			},
		}
		const brief = await knowledgeBrief('transport', onTrip, 'Lisbon, Portugal')
		expect(brief).toContain('- 2027-01-02 zapping-fare: Zapping costs €1.77 a ride <https://carris.pt/fares> (@new v2)')
		expect(brief).toContain('tram-28e: Tram 28E runs every 12 minutes')
		expect(brief).not.toContain('€1.72')
		expect(read).toHaveBeenCalledWith({
			page: 'place:org_1:lisbon-pt#getting-around',
			sequence: { limit: 100 },
		}, {})
	})
})
