import type { GermanHoliday, GlobalHoliday } from '$lib/mastra/holidays'
import type { TravelWarningListResponse, TravelWarningResponse } from '$lib/types'
import type { CountryBasics, CountryCode } from './country-list'

const PUBLIC_MASTRA_API_URL: string = import.meta.env.PUBLIC_MASTRA_API_URL || 'http://localhost:4111'

/**
 * A helper function to make API requests to the Mastra backend
 */
async function fetchWrapper(method: 'GET' | 'PATCH' | 'DELETE', url: string, body?: any) {
	const options: RequestInit = {
		method,
		headers: {
			'Content-Type': 'application/json',
		},
	}

	if (body) {
		options.body = JSON.stringify(body)
	}

	const res = await fetch(`${PUBLIC_MASTRA_API_URL}${url}`, options)

	if (!res.ok) {
		const err = await res.text()
		throw new Error(`Failed to ${method} ${url}: ${err}`)
	}

	return {
		success: true,
		result: await res.json(),
	}
}

/**
 * Delete a memory thread by its ID and agent ID
 */
export async function deleteMemoryThread(threadId: string, agentId: string) {
	return fetchWrapper('DELETE', `/api/memory/threads/${threadId}?agentId=${agentId}`)
}

/**
 * Update a memory thread's title, metadata, or resource ID
 */
export async function updateMemoryThread(
	threadId: string,
	agentId: string,
	data: { title?: string, metadata?: Record<string, unknown>, resourceId?: string },
) {
	return fetchWrapper('PATCH', `/api/memory/threads/${threadId}?agentId=${agentId}`, data)
}

/**
 * Fetch German holidays
 */
export async function getGermanHolidays(): Promise<GermanHoliday[]> {
	const res = await fetch('https://get.api-feiertage.de/')

	if (!res.ok) {
		throw new Error('Failed to fetch German holidays')
	}

	const data = await res.json() as { status: string, feiertage: GermanHoliday[] }

	if (data.status !== 'success') {
		throw new Error('Failed to fetch German holidays')
	}

	return data.feiertage
}

/**
 * Fetch global holidays for a given country and year
 */
export async function getGlobalHolidays(countryCode: CountryCode, year: number): Promise<GlobalHoliday[]> {
	const res = await fetch(`https://date.nager.at/api/v3/PublicHolidays/${year}/${countryCode}`)

	if (!res.ok) {
		throw new Error('Failed to fetch global holidays')
	}

	const data = await res.json() as GlobalHoliday[]

	return data
}

/**
 * Fetch basic country information from the REST Countries API
 */
export async function getCountryInfo(countryCode: CountryCode): Promise<CountryBasics> {
	const res = await fetch(`https://restcountries.com/v3.1/alpha/${countryCode}`)

	if (!res.ok) {
		throw new Error('Failed to fetch country info')
	}

	const data = await res.json() as CountryBasics[]

	if (data.length === 0) {
		throw new Error('No country info found')
	}

	return data[0]
}

/**
 * Fetch exchange rate from Euro to the local currency of the given country code
 */
export async function getExchangeRateToEuro(currencyCode?: string): Promise<number> {
	if (!currencyCode) {
		throw new Error('No currency code provided')
	}

	const res = await fetch('https://latest.currency-api.pages.dev/v1/currencies/eur.json')

	if (!res.ok) {
		throw new Error('Failed to fetch exchange rates')
	}

	const data = await res.json() as Record<string, Record<string, number>>

	const rate = data.eur[currencyCode.toLowerCase()]

	if (!rate) {
		throw new Error(`No exchange rate found for country code: ${currencyCode}`)
	}

	return rate
}

/**
 * Get the "content ID" from the german foreign office travel warnings for a given country code
 */
export async function getFOContentId(countryCode: CountryCode): Promise<string> {
	const res = await fetch('https://www.auswaertiges-amt.de/opendata/travelwarning')

	if (!res.ok) {
		throw new Error('Failed to fetch foreign office data')
	}

	const data = await res.json() as TravelWarningListResponse

	const entryId = Object.keys(data.response).find(id => data.response[id].countryCode === countryCode)

	if (!entryId) {
		throw new Error(`No foreign office data found for country code: ${countryCode}`)
	}

	return entryId
}

/**
 * Fetch detailed travel warning information from the german foreign office for a given content ID
 */
export async function getFODetails(contentId: string): Promise<string> {
	const res = await fetch(`https://www.auswaertiges-amt.de/opendata/travelwarning/${contentId}`)

	if (!res.ok) {
		throw new Error('Failed to fetch foreign office details')
	}

	const data = await res.json() as TravelWarningResponse

	return data.response[contentId].content
}

interface WikipediaSummaryResponse {
	originalimage?: {
		source: string
		width: number
		height: number
	}
	thumbnail?: {
		source: string
		width: number
		height: number
	}
	title: string
	description?: string
}

type WikipediaSearchResponse = [
	query: string,
	titles: string[],
	descriptions: string[],
	urls: string[],
]

/**
 * Search Wikipedia for an article and return the canonical title
 * @param query - The search query (e.g., "eiffel tower", "croissant")
 * @returns The canonical Wikipedia article title, or null if not found
 */
export async function searchWikipedia(query: string): Promise<string | null> {
	const encodedQuery = encodeURIComponent(query)
	const res = await fetch(
		`https://en.wikipedia.org/w/api.php?action=opensearch&search=${encodedQuery}&limit=1&format=json`,
	)

	if (!res.ok) {
		throw new Error(`Failed to search Wikipedia for "${query}"`)
	}

	const data = await res.json() as WikipediaSearchResponse
	const [, titles] = data

	// Return the first result's title, or null if no results
	return titles[0] ?? null
}

/**
 * Fetch the highest resolution lead image from a Wikipedia article
 * Uses search to find the correct article title if direct fetch fails
 * @param title - The Wikipedia article title or search query (e.g., "Eiffel Tower", "croissant", "paris")
 * @returns The URL of the original (highest resolution) image, or null if no image exists
 */
export async function getWikipediaImage(title: string): Promise<string | null> {
	// Helper function to fetch summary for a given title
	async function fetchSummary(articleTitle: string): Promise<WikipediaSummaryResponse | null> {
		const encodedTitle = encodeURIComponent(articleTitle.replace(/ /g, '_'))
		const res = await fetch(`https://en.wikipedia.org/api/rest_v1/page/summary/${encodedTitle}`)

		if (!res.ok) {
			return null
		}

		return await res.json() as WikipediaSummaryResponse
	}

	// First, try direct fetch with the provided title
	let summary = await fetchSummary(title)

	// If direct fetch fails, try searching for the article
	if (!summary) {
		const canonicalTitle = await searchWikipedia(title)

		if (!canonicalTitle) {
			throw new Error(`No Wikipedia article found for "${title}"`)
		}

		// Fetch summary with the canonical title from search
		summary = await fetchSummary(canonicalTitle)

		if (!summary) {
			throw new Error(`Failed to fetch Wikipedia summary for "${canonicalTitle}" (found via search)`)
		}
	}

	// Return the original image URL if it exists, otherwise null
	return summary.originalimage?.source ?? null
}
