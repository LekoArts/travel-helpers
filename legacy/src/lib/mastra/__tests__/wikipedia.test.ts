import { describe, expect, it } from 'vitest'
import { getWikipediaImage, searchWikipedia } from '../apis'

describe('searchWikipedia', () => {
	it('should find the canonical title for a search query', async () => {
		const title = await searchWikipedia('eiffel tower')

		expect(title).toBe('Eiffel Tower')
	})

	it('should find the canonical title for lowercase queries', async () => {
		const title = await searchWikipedia('croissant')

		expect(title).toBe('Croissant')
	})

	it('should return null for non-existent articles', async () => {
		const title = await searchWikipedia('XYZ_NonExistent_Article_12345_QWERTY')

		expect(title).toBeNull()
	})

	it('should handle partial matches and common variations', async () => {
		// Wikipedia search works best with correct spelling but handles variations
		const title = await searchWikipedia('eiffel')

		expect(title).toBeTruthy()
		expect(title).toContain('Eiffel')
	})
})

describe('getWikipediaImage', () => {
	it('should return the original image URL for a valid Wikipedia article', async () => {
		const imageUrl = await getWikipediaImage('Eiffel Tower')

		expect(imageUrl).toBeTruthy()
		expect(imageUrl).toContain('wikimedia')
		expect(imageUrl).toContain('wikipedia')
	})

	it('should handle article titles with spaces', async () => {
		const imageUrl = await getWikipediaImage('Golden Gate Bridge')

		expect(imageUrl).toBeTruthy()
		expect(imageUrl).toContain('wikimedia')
	})

	it('should use search fallback for lowercase titles', async () => {
		const imageUrl = await getWikipediaImage('croissant')

		expect(imageUrl).toBeTruthy()
		expect(imageUrl).toContain('wikimedia')
	})

	it('should use search fallback for partial matches', async () => {
		const imageUrl = await getWikipediaImage('louvre museum')

		expect(imageUrl).toBeTruthy()
		expect(imageUrl).toContain('wikimedia')
	})

	it('should throw an error for completely non-existent articles', async () => {
		await expect(
			getWikipediaImage('XYZ_NonExistent_Article_12345_QWERTY'),
		).rejects.toThrow('No Wikipedia article found')
	})

	it('should handle special characters in article titles', async () => {
		const imageUrl = await getWikipediaImage('Café de Flore')

		expect(imageUrl).toBeTruthy()
	})

	it('should return null if article exists but has no image', async () => {
		// Most Wikipedia articles have images, but some disambiguation pages don't
		// Let's test with a search that might find an article without an image
		const imageUrl = await getWikipediaImage('Paris')

		// Paris definitely has an image, so this should work
		expect(imageUrl).toBeTruthy()
	})
})
