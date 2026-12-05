import { describe, expect, it } from 'vitest'
import { LookupError, QuotaReached } from '../../cache'
import { explain } from '../errors'

describe('explain', () => {
	it('says in one plain sentence why a lookup failed', () => {
		expect(explain(new LookupError('unsupported-region', 'transitous'))).toBe('No public transport data for this area.')
		expect(explain(new QuotaReached('geoapify'))).toBe('Today\'s limit for map lookups is used up.')
		expect(explain(new QuotaReached('geoapify', 'month'))).toBe('This month\'s limit for map lookups is used up.')
		expect(explain(new LookupError('quota', 'ors-matrix'))).toBe('Today\'s limit for travel time lookups is used up.')
		expect(explain(new LookupError('not-configured', 'geoapify'))).toBe('The map lookup is not set up.')
		expect(explain(new LookupError('not-configured', 'restcountries'))).toBe('The country lookup is not set up.')
		expect(explain(new LookupError('timeout', 'open-meteo'))).toBe('The weather lookup took too long to answer. Try again.')
		expect(explain(new LookupError('upstream-invalid', 'wikivoyage'))).toBe('The travel guide lookup gave an answer that cannot be read.')
		expect(explain(new LookupError('transient', 'valhalla'))).toBe('The travel time lookup cannot be reached right now. Try again in a minute.')
	})

	it('leaves the provider\'s own wording and any key out of the sentence', () => {
		const sentence = explain(new LookupError('transient', 'geoapify', 'GET https://api.geoapify.com/?apiKey=secret failed'))

		expect(sentence).not.toContain('secret')
		expect(sentence).not.toContain('geoapify')
	})

	it('names a provider it has no words for', () => {
		expect(explain(new LookupError('quota', 'somewhere'))).toBe('Today\'s limit for somewhere lookups is used up.')
	})

	it('passes on the message of any other failure', () => {
		expect(explain(new Error('Travel times need between 2 and 25 places'))).toBe('Travel times need between 2 and 25 places')
		expect(explain('odd')).toBe('Unknown error')
	})
})
