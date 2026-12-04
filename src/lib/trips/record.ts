import type { Knowledge } from '@mastra/core/knowledge'

/** What code needs of Knowledge to keep a trip's record. Both write without checking a scope: the caller decides it. */
export type RecordKnowledge = Pick<Knowledge, 'upsertPage' | 'addNote'>

export type Recorded
	= | { status: 'saved', pageId: string }
		| { status: 'error', errorMessage: string }

/**
 * A trip's record in Knowledge, written by code. `undefined` from either
 * function means there is no Knowledge to write to. A write that failed comes
 * back as an error value, so the run that asked goes on.
 */
export interface TripRecord {
	/** Write a page on the trip, replacing what the page held. */
	saveTripPage: (tripId: string, name: string, body: string) => Promise<Recorded | undefined>
	/** Add a dated note to a page on the trip. The page is made when it is not there yet. */
	noteOnTrip: (tripId: string, page: string, text: string) => Promise<Recorded | undefined>
}

const AUTHOR = 'fleet'
/** A trip id is one piece of a scope address, and a page name one key of a path. */
const PIECE = /^[\w-]+$/

/** `Entry rules` for the page `entry-rules`. */
const title = (page: string): string => page.charAt(0).toUpperCase() + page.slice(1).replaceAll('-', ' ')

/**
 * The one place where code writes Knowledge. Host writes check no scopes, so
 * nothing here takes a scope address: the address is built from a trip id, and
 * that id has to come from a signed traveler or a workflow's own input, never
 * from what a model wrote.
 */
export function tripRecord(knowledge: RecordKnowledge | undefined, orgId: string | undefined, log: (message: string) => void = () => {}): TripRecord {
	let said = false
	const write = async (tripId: string, page: string, put: (to: { scope: string, path: string, name: string }) => Promise<string>): Promise<Recorded | undefined> => {
		if (!knowledge || !orgId) {
			if (!said)
				log('Knowledge is not set up, so nothing is written to a trip\'s record.')
			said = true
			return undefined
		}
		if (!PIECE.test(tripId) || !PIECE.test(page))
			return { status: 'error', errorMessage: 'That is not a trip or a page name.' }
		try {
			return { status: 'saved', pageId: await put({
				scope: `trip:${orgId}:${tripId}`,
				path: page,
				name: title(page),
			}) }
		}
		catch (error) {
			return {
				status: 'error',
				errorMessage: error instanceof Error
					? error.message
					: 'unknown error',
			}
		}
	}
	return {
		saveTripPage: (tripId, name, body) => write(tripId, name, async (to) => {
			const { page } = await knowledge!.upsertPage({ ...to, body, author: AUTHOR })
			return page.id
		}),
		noteOnTrip: (tripId, page, text) => write(tripId, page, async (to) => {
			// A note needs its page. Leaving the body out keeps what the page already says.
			const made = await knowledge!.upsertPage({ ...to, author: AUTHOR })
			await knowledge!.addNote({
				scope: to.scope,
				path: to.path,
				text,
				author: AUTHOR,
			})
			return made.page.id
		}),
	}
}
