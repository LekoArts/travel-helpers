import type { Candidate } from '../candidates'
import type { Plan } from '../plan'
import { describe, expect, it } from 'vitest'
import { candidateSchema, mergeCandidates, rankCandidates, visitedStops, wasVisited } from '../candidates'

function place(over: Partial<Candidate> & { name: string }): Candidate {
	return {
		kind: 'sight',
		lat: 38.7139,
		lon: -9.1394,
		wikidata: null,
		openingHours: null,
		hoursSource: 'none',
		notability: null,
		outdoor: false,
		why: '',
		source: 'map',
		...over,
	}
}

describe('mergeCandidates', () => {
	it('makes one place of two entries with the same Wikidata id, whatever they are called', () => {
		const merged = mergeCandidates([
			[
				place({
					name: 'Belém Tower',
					wikidata: 'Q215003',
					lat: null,
					lon: null,
					source: 'guide',
					why: 'A fort in the river.',
				}),
			],
			[
				place({
					name: 'Torre de Belém',
					wikidata: 'Q215003',
					lat: 38.6916,
					lon: -9.216,
					notability: 57,
					openingHours: 'Tu-Su 10:00-17:30',
					hoursSource: 'map',
				}),
			],
		])
		expect(merged).toEqual([
			place({
				name: 'Belém Tower',
				wikidata: 'Q215003',
				lat: 38.6916,
				lon: -9.216,
				notability: 57,
				openingHours: 'Tu-Su 10:00-17:30',
				hoursSource: 'map',
				source: 'map',
				why: 'A fort in the river.',
			}),
		])
	})

	it('makes one place of the same name, accents and case aside, within 75 m', () => {
		const merged = mergeCandidates([
			[
				place({ name: 'Café A Brasileira', lat: 38.71070, lon: -9.14210 }),
				place({
					name: 'cafe a brasileira',
					lat: 38.71100,
					lon: -9.14210,
					why: 'Old coffee house.',
				}),
			],
		])
		expect(merged).toHaveLength(1)
		expect(merged[0]).toMatchObject({ name: 'Café A Brasileira', why: 'Old coffee house.' })
	})

	it('keeps the same name apart when the two stand further apart than that', () => {
		const merged = mergeCandidates([
			[
				place({ name: 'Pastelaria Central', lat: 38.7107, lon: -9.1421 }),
				place({ name: 'Pastelaria Central', lat: 38.7207, lon: -9.1421 }),
			],
		])
		expect(merged).toHaveLength(2)
	})

	it('never merges two different names for standing close, or on the same spot', () => {
		const merged = mergeCandidates([
			[
				place({ name: 'Museu do Carmo', lat: 38.7120, lon: -9.1404 }),
				place({
					name: 'Café do Carmo',
					kind: 'meal',
					lat: 38.7120,
					lon: -9.1404,
				}),
			],
		])
		expect(merged.map(candidate => candidate.name)).toEqual(['Museu do Carmo', 'Café do Carmo'])
	})

	it('keeps two different Wikidata ids apart even under one name', () => {
		const merged = mergeCandidates([
			[
				place({ name: 'Igreja de São Roque', wikidata: 'Q1', notability: 3 }),
				place({ name: 'Igreja de São Roque', wikidata: 'Q2', notability: 4 }),
			],
		])
		expect(merged).toHaveLength(2)
	})

	it('takes hours from the place\'s own page over the map\'s, and a page in Knowledge as the source', () => {
		const [merged] = mergeCandidates([
			[
				place({ name: 'Museu Nacional do Azulejo', openingHours: 'Mo-Su 10:00-18:00', hoursSource: 'map' }),
			],
			[
				place({
					name: 'Museu Nacional do Azulejo',
					openingHours: 'Tu-Su 10:00-13:00,14:00-18:00',
					hoursSource: 'official',
					source: 'knowledge',
				}),
			],
		])
		expect(merged).toMatchObject({ openingHours: 'Tu-Su 10:00-13:00,14:00-18:00', hoursSource: 'official', source: 'knowledge' })
	})

	it('takes the hours of the second entry when the first has none, though both are from the map', () => {
		const [merged] = mergeCandidates([
			[
				place({ name: 'Museu Nacional do Azulejo', openingHours: null, hoursSource: 'map' }),
			],
			[
				place({ name: 'Museu Nacional do Azulejo', openingHours: 'Mo-Su 10:00-18:00', hoursSource: 'map' }),
			],
		])
		expect(merged).toMatchObject({ openingHours: 'Mo-Su 10:00-18:00', hoursSource: 'map' })
	})
})

describe('rankCandidates', () => {
	const none = { interests: [], visited: [], wantNew: false }

	it('leaves out places the travelers named as visited when they want new ones', () => {
		const ranked = rankCandidates([
			place({ name: 'Belém Tower (Torre de Belém)' }),
			place({ name: 'Castelo de São Jorge' }),
		], {
			interests: [],
			visited: ['torre de belem'],
			wantNew: true,
		})
		expect(ranked.map(candidate => candidate.name)).toEqual(['Castelo de São Jorge'])
	})

	it('keeps visited places when the travelers did not ask for new ones', () => {
		const ranked = rankCandidates([
			place({ name: 'Torre de Belém' }),
		], {
			interests: [],
			visited: ['Torre de Belém'],
			wantNew: false,
		})
		expect(ranked).toHaveLength(1)
	})

	it('assumes nothing visited: without a named place everything stays', () => {
		const ranked = rankCandidates([
			place({ name: 'Torre de Belém', notability: 57 }),
		], { interests: [], visited: [], wantNew: true })
		expect(ranked).toHaveLength(1)
	})

	it('does not take a longer name for a visited one', () => {
		expect(wasVisited('Jardim da Torre de Belém', ['Torre de Belém'])).toBe(false)
	})

	it('puts what speaks to the travelers\' interests before what is better known', () => {
		const ranked = rankCandidates([
			place({ name: 'Praça do Comércio', notability: 60 }),
			place({ name: 'Museu Nacional do Azulejo', notability: 20, why: 'Tiles from five centuries.' }),
		], {
			...none,
			interests: ['Tiles'],
		})
		expect(ranked[0]!.name).toBe('Museu Nacional do Azulejo')
	})

	it('puts the better known first, and a place without a count after every place with one', () => {
		const ranked = rankCandidates([
			place({ name: 'A', notability: null }),
			place({ name: 'B', notability: 0 }),
			place({ name: 'C', notability: 40 }),
		], none)
		expect(ranked.map(candidate => candidate.name)).toEqual(['C', 'B', 'A'])
	})

	it('spreads the kinds among equals, so that the top is not all of one kind', () => {
		const ranked = rankCandidates([
			place({ name: 'Church A' }),
			place({ name: 'Church B' }),
			place({ name: 'Tasca', kind: 'meal' }),
			place({ name: 'Tram ride', kind: 'activity' }),
		], none)
		expect(ranked.map(candidate => candidate.kind)).toEqual(['sight', 'meal', 'activity', 'sight'])
	})

	it('gives the same order whatever order the candidates came in', () => {
		const candidates = [
			place({ name: 'Zoo', notability: 5 }),
			place({ name: 'Aquarium', notability: 5 }),
			place({ name: 'Market', kind: 'meal', notability: 5 }),
			place({ name: 'Castle', notability: 30 }),
		]
		const once = rankCandidates(candidates, none)
		expect(rankCandidates([...candidates].reverse(), none)).toEqual(once)
		expect(rankCandidates(once, none)).toEqual(once)
	})
})

describe('visitedStops', () => {
	const plan: Plan = {
		days: [
			{
				date: '2027-03-13',
				theme: '',
				stops: [
					{
						name: 'Torre de Belém',
						kind: 'sight',
						start: '10:00',
						end: '11:00',
						lat: null,
						lon: null,
						arriveBy: null,
						fixed: false,
						note: '',
						openingHours: null,
						hoursSource: 'none',
					},
					{
						name: 'Torre de Belém',
						kind: 'meal',
						start: '20:00',
						end: '22:00',
						lat: null,
						lon: null,
						arriveBy: 'walk',
						fixed: true,
						note: '',
						openingHours: null,
						hoursSource: 'none',
					},
				],
			},
		],
		assumptions: [],
		unknowns: [],
	}

	it('names a stop the travelers have been to, and leaves a booking alone', () => {
		expect(visitedStops(plan, ['Torre de Belem'])).toEqual([
			{
				severity: 'error',
				date: '2027-03-13',
				message: expect.stringContaining('"Torre de Belém" is a place the travelers have been to'),
			},
		])
	})

	it('finds nothing when no place was named', () => {
		expect(visitedStops(plan, [])).toEqual([])
	})
})

describe('candidateSchema', () => {
	it('carries nothing but data about a place: no field for a tool, a trip or a scope', () => {
		expect(Object.keys(candidateSchema.shape).sort()).toEqual([
			'hoursSource',
			'kind',
			'lat',
			'lon',
			'name',
			'notability',
			'openingHours',
			'outdoor',
			'source',
			'why',
			'wikidata',
		])
		const parsed = candidateSchema.parse({
			...place({ name: 'A' }),
			tool: 'save_plan',
			tripId: 't2',
			scope: 'private:x',
		})
		expect(parsed).toEqual(place({ name: 'A' }))
	})

	it('refuses a Wikidata id that is not one', () => {
		expect(candidateSchema.safeParse(place({ name: 'A', wikidata: 'Q1; DROP' })).success).toBe(false)
	})
})
