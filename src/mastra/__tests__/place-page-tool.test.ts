import { beforeEach, describe, expect, it, vi } from 'vitest'
import { findLocation } from '../../lib/travel/places'
import { placePages, placePageTool } from '../tools/place-page-tool'

vi.mock('../../lib/travel/places', () => ({
	findLocation: vi.fn(),
}))

const found = vi.mocked(findLocation)

describe('place_page', () => {
	beforeEach(() => found.mockReset())

	it('gives a sight the scope of the city it is in, and a page per heading', async () => {
		found.mockResolvedValue({
			name: 'Dom Pedro IV Square',
			city: 'Lisbon',
			address: 'Rossio, Lisbon, Portugal',
			lat: 38.71,
			lon: -9.14,
			countryCode: 'PT',
			timezone: 'Europe/Lisbon',
			source: 'test',
		})

		expect(await placePages('Rossio, Lisbon', 'org_1')).toEqual({
			status: 'success',
			result: {
				place: 'Lisbon, PT',
				scope: 'place:org_1:lisbon-pt',
				pages: {
					'Getting around': 'place:org_1:lisbon-pt#getting-around',
					'Areas': 'place:org_1:lisbon-pt#areas',
					'Hours confirmed': 'place:org_1:lisbon-pt#hours-confirmed',
					'Food': 'place:org_1:lisbon-pt#food',
					'Entry and safety': 'place:org_1:lisbon-pt#entry-and-safety',
					'Light and views': 'place:org_1:lisbon-pt#light-and-views',
				},
			},
		})
	})

	it('takes the found name when the map names no city', async () => {
		found.mockResolvedValue({
			name: 'Lisbon',
			address: 'Lisbon, Portugal',
			lat: 38.72,
			lon: -9.14,
			countryCode: 'PT',
			timezone: '',
			source: 'test',
		})

		expect(await placePages('Lisboa', 'org_1')).toMatchObject({
			result: { scope: 'place:org_1:lisbon-pt' },
		})
	})

	it('says so when the place is not on the map or has no town to tell', async () => {
		found.mockResolvedValueOnce(undefined)
		expect(await placePages('Nowhere', 'org_1')).toEqual({ status: 'error', errorMessage: 'Could not find "Nowhere" on the map.' })

		found.mockResolvedValueOnce({
			name: 'Mid-Atlantic',
			address: '',
			lat: 0,
			lon: 0,
			countryCode: '',
			timezone: '',
			source: 'test',
		})
		expect(await placePages('Mid-Atlantic', 'org_1')).toEqual({ status: 'error', errorMessage: 'Could not tell which town or city "Mid-Atlantic" is in.' })
	})

	it('answers that Knowledge is not set up, and asks the map nothing, when it is not', async () => {
		expect(await placePageTool.execute!({ place: 'Lisbon' }, {} as never)).toEqual({ status: 'error', errorMessage: 'Knowledge is not set up.' })
		expect(found).not.toHaveBeenCalled()
	})
})
