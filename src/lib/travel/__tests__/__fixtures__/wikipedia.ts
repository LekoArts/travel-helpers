/** Recorded shapes from Wikipedia's opensearch and REST summary APIs. */

export const OPENSEARCH_EIFFEL = [
	'eiffel tower',
	['Eiffel Tower'],
	['Tower in Paris, France'],
	['https://en.wikipedia.org/wiki/Eiffel_Tower'],
]

export const OPENSEARCH_NOTHING = [
	'xyz nonexistent article',
	[],
	[],
	[],
]

export const SUMMARY_EIFFEL = {
	type: 'standard',
	title: 'Eiffel Tower',
	displaytitle: 'Eiffel Tower',
	description: 'Tower in Paris, France',
	originalimage: {
		source: 'https://upload.wikimedia.org/wikipedia/commons/8/85/Tour_Eiffel_Wikimedia_Commons.jpg',
		width: 3000,
		height: 4000,
	},
	thumbnail: {
		source: 'https://upload.wikimedia.org/wikipedia/commons/thumb/8/85/Tour_Eiffel_Wikimedia_Commons.jpg/320px-Tour_Eiffel_Wikimedia_Commons.jpg',
		width: 320,
		height: 427,
	},
}

export const SUMMARY_WITHOUT_IMAGE = {
	type: 'standard',
	title: 'A page without a lead image',
	displaytitle: 'A page without a lead image',
	description: 'Disambiguation page',
}
