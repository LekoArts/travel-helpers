import type { Traveler } from '../../lib/trips/access'
import { describe, expect, it } from 'vitest'
import { travelerScopes } from '../fleet'

const inPost: Traveler = {
	personId: 'alice',
	name: 'Alice',
	place: 'trip',
	tripId: 't1',
	tripIds: ['t1'],
}
const inDm: Traveler = {
	personId: 'alice',
	name: 'Alice',
	place: 'dm',
	tripIds: ['t1', 't2'],
}

describe('travelerScopes', () => {
	it('gives a trip post its one trip and nobody\'s private area', () => {
		const scopes = travelerScopes('concierge', 'acme', inPost, [])

		expect(scopes).toEqual([
			'org:acme',
			'trip:acme:t1',
			'org:acme:edit',
			'trip:acme:t1:edit',
		])
	})

	it('gives a DM the person\'s trips and their own private area', () => {
		const scopes = travelerScopes('concierge', 'acme', inDm, [])

		expect(scopes).toContain('trip:acme:t2:edit')
		expect(scopes.filter(scope => scope.startsWith('private:'))).toEqual(['private:acme:alice'])
	})

	it('keeps edit and private scopes from agents that are not the concierge', () => {
		const scopes = travelerScopes('flights', 'acme', inDm, [])

		expect(scopes).toEqual(['org:acme', 'trip:acme:t1', 'trip:acme:t2'])
	})

	it('drops scopes a caller sent and keeps Memory\'s own', () => {
		const sent = [
			'resource:trip:t1',
			'thread:abc',
			'org:acme:edit',
			'private:acme:bob',
			'trip:acme:t9',
		]

		expect(travelerScopes('concierge', 'acme', undefined, sent)).toEqual(['resource:trip:t1', 'thread:abc'])
		expect(travelerScopes('concierge', 'acme', inPost, sent)).not.toContain('private:acme:bob')
		expect(travelerScopes('concierge', 'acme', inPost, sent)).not.toContain('trip:acme:t9')
	})

	it('holds nothing when the organization is unknown', () => {
		expect(travelerScopes('concierge', undefined, inDm, [])).toEqual([])
	})
})
