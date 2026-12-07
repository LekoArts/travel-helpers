import { LookupError, QuotaReached } from '../cache'

/** What each provider is asked for, in a traveler's words. */
const LOOKS_UP: Record<string, string> = {
	'geoapify': 'map',
	'photon': 'map',
	'ors-matrix': 'travel time',
	'valhalla': 'travel time',
	'open-meteo': 'weather',
	'wikivoyage': 'travel guide',
	'wikipedia': 'Wikipedia',
	'nager': 'public holiday',
	'feiertage': 'public holiday',
	'currency-api': 'exchange rate',
	'restcountries': 'country',
	'auswaertiges-amt': 'travel advice',
	'transitous': 'public transport',
	'nominatim': 'opening hours',
	'wikidata': 'place notability',
	'google-places': 'place ratings',
	'google-place-ids': 'place ratings',
	'google-place-details': 'place ratings',
	'kakao-keyword': 'Kakao Map place',
	'kakao-category': 'Kakao Map place',
	'kakao-transit': 'Kakao Map route',
	'ticketmaster': 'events',
	'serpapi-flights': 'flight search',
	'gdacs': 'natural hazards',
	'usgs': 'earthquake',
}

/** One plain sentence on why a lookup failed, for a tool's `errorMessage`. */
export function explain(error: unknown): string {
	if (!(error instanceof LookupError)) {
		return error instanceof Error
			? error.message
			: 'Unknown error'
	}
	const what = LOOKS_UP[error.provider] ?? error.provider
	switch (error.kind) {
		case 'not-configured':
			return `The ${what} lookup is not set up.`
		case 'unsupported-region':
			return `No ${what} data for this area.`
		case 'quota':
			// Our own count says how much of a day or month is left; anything else is the provider turning requests away.
			if (!(error instanceof QuotaReached))
				return `The ${what} service is turning requests away for now. Try again later, and ask for fewer at once.`
			return error.period === 'month'
				? `This month's limit for ${what} lookups is used up.`
				: `Today's limit for ${what} lookups is used up.`
		case 'timeout':
			return `The ${what} lookup took too long to answer. Try again.`
		case 'upstream-invalid':
			return `The ${what} lookup gave an answer that cannot be read.`
		case 'transient':
			return `The ${what} lookup cannot be reached right now. Try again in a minute.`
	}
}
