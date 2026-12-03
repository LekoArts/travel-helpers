import { describe, expect, it } from 'vitest'
import { whereYouAre } from '../agents/concierge'

const people = [
	{ id: 'ada', name: 'Ada', discordId: '111' },
	{ id: 'ben', name: 'Ben', discordId: '222' },
]

describe('whereYouAre', () => {
	it('tells a trip post how to recognise every writer, not who wrote first', () => {
		const text = whereYouAre({
			personId: 'ada',
			name: 'Ada',
			place: 'trip',
			tripId: 't1',
			tripIds: ['t1'],
		}, people)
		expect(text).toContain('authorId 111 is Ada, profile travelers/ada')
		expect(text).toContain('authorId 222 is Ben, profile travelers/ben')
		expect(text).not.toContain('You are talking to')
	})

	it('names only the person in a private conversation', () => {
		const text = whereYouAre({
			personId: 'ada',
			name: 'Ada',
			place: 'dm',
			tripIds: [],
		}, people)
		expect(text).toContain('travelers/ada')
		expect(text).not.toContain('Ben')
		expect(text).not.toContain('authorId')
	})

	it('says nothing on a run without a traveler', () => {
		expect(whereYouAre(undefined, people)).toBe('')
	})
})
