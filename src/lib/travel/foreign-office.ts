import type { CountryCode } from './country-list'
import { z } from 'zod'
import { cachedJson } from './lookup'

const PROVIDER = 'auswaertiges-amt'
/**
 * Travel advice can change within a day. Fifteen minutes keeps repeated
 * answers cheap while any stale copy that outlives an outage is at most a
 * quarter of an hour old in normal operation; the tool says when it was read.
 */
const MAX_AGE_MS = 15 * 60 * 1000
const LIST_KEY = 'v2:list'

const warningSchema = z.object({
	lastModified: z.number(),
	effective: z.number(),
	title: z.string(),
	countryCode: z.string(),
	iso3CountryCode: z.string(),
	countryName: z.string(),
	warning: z.boolean(),
	partialWarning: z.boolean(),
	situationWarning: z.boolean(),
	situationPartWarning: z.boolean(),
	lastChanges: z.string(),
	content: z.string(),
})

const listSchema = z.object({
	// The provider mixes country entries with numeric and list metadata.
	response: z.record(z.string(), z.unknown()),
})

const CONTENT_ID = /^[\w-]{1,50}$/

async function list(): Promise<z.infer<typeof listSchema>> {
	const { data } = await cachedJson({
		provider: PROVIDER,
		key: LIST_KEY,
		maxAgeMs: MAX_AGE_MS,
		url: 'https://www.auswaertiges-amt.de/opendata/travelwarning',
		schema: listSchema,
	})
	return data
}

/** The foreign office's id for a country, or a failure a tool can explain. */
export async function getFOContentId(countryCode: CountryCode): Promise<string> {
	const { response } = await list()
	const id = Object.entries(response).find(([, entry]) => {
		if (typeof entry !== 'object' || entry === null || !('countryCode' in entry))
			return false
		return entry.countryCode === countryCode
	})?.[0]
	if (!id)
		throw new Error(`No foreign office data found for country code: ${countryCode}`)
	if (!CONTENT_ID.test(id))
		throw new Error('The foreign office gave an id that cannot be read')
	return id
}

/**
 * The travel advice for one content id, with when it was read and the public
 * page it stands on. The open data carries no link, but the site opens a
 * country's advice page from its content id alone.
 */
export async function getFODetails(contentId: string): Promise<{ content: string, url: string, retrievedAt: string }> {
	if (!CONTENT_ID.test(contentId))
		throw new Error('The foreign office gave an id that cannot be read')

	// The answer must hold this id, not merely look like a map of advice:
	// otherwise a cached empty reply would pass for fresh advice. Other
	// response keys carry metadata, so only the requested entry is checked.
	const schema = z.object({
		response: z.record(z.string(), z.unknown()),
	})
		.refine(data => warningSchema.safeParse(data.response[contentId]).success, 'The advice for this id is missing')
	const { data, retrievedAt } = await cachedJson({
		provider: PROVIDER,
		key: `v2:details:${contentId}`,
		maxAgeMs: MAX_AGE_MS,
		url: `https://www.auswaertiges-amt.de/opendata/travelwarning/${encodeURIComponent(contentId)}`,
		schema,
		invalidMessage: 'The foreign office gave no advice for this country',
	})
	const warning = warningSchema.parse(data.response[contentId])
	return {
		content: warning.content,
		url: `https://www.auswaertiges-amt.de/de/${contentId}`,
		retrievedAt,
	}
}
