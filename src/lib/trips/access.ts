import type { RequestContext } from '@mastra/core/request-context'
import type { Roster } from './roster'
import type { TripStore } from './store'
import { Buffer } from 'node:buffer'
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import process from 'node:process'

/** Who a run is for and where it happens. Set by server code, never by the model. */
export interface Traveler {
	/** The person whose message started the run. Others may write in a trip post while it runs. */
	personId: string
	name: string
	/**
	 * `dm`: the person's private conversation, covering all their trips.
	 * `trip`: a forum post, covering that one trip and visible to its forum.
	 */
	place: 'dm' | 'trip'
	/** The trip of a `trip` run. */
	tripId?: string
	/** The trips this run may work on. */
	tripIds: string[]
}

export type Access
	= | { allowed: true, traveler: Traveler }
		| { allowed: false, reason: 'unknown-person' | 'private-forum' | 'not-a-trip-place', message: string }

export interface IncomingMessage {
	/** The adapter's thread id: `discord:<server>:<channel>` or `discord:<server>:<forum>:<post>`. */
	threadId: string
	isDM: boolean
	discordUserId: string
}

const TRAVELER_KEY = 'traveler'
/** The person a scheduled run works for: the fleet itself, on one trip. */
export const FLEET_PERSON = 'fleet'
const CLOCK_SKEW_MS = 5 * 60 * 1000
/** A traveler younger than this is believed as it is. */
const FRESH_MS = 24 * 60 * 60 * 1000
/** An older one is believed only while its person is still known, and never past this age. */
const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000

// Request contexts are saved and sent between servers as JSON, and API callers
// can put their own values on one. A traveler is therefore signed with a key
// only this deployment has. Without `TRAVELER_SIGNING_KEY` the key lasts as
// long as the process, and work picked up after a restart starts without one.
if (process.env.NODE_ENV === 'production' && !process.env.TRAVELER_SIGNING_KEY)
	throw new Error('TRAVELER_SIGNING_KEY is not set. Without it, background work loses its traveler on every restart.')
const signingKey = process.env.TRAVELER_SIGNING_KEY || randomBytes(32).toString('hex')

interface SignedTraveler extends Traveler {
	issuedAt: number
	signature: string
}

function sign(traveler: Traveler, issuedAt: number): string {
	const { personId, name, place, tripId = null, tripIds } = traveler
	return createHmac('sha256', signingKey)
		.update(JSON.stringify([
			personId,
			name,
			place,
			tripId,
			tripIds,
			issuedAt,
		]))
		.digest('hex')
}

/** Put the traveler on a run's request context. Only server code that decided who a run is for calls this. */
export function setTraveler(requestContext: RequestContext, traveler: Traveler, now = Date.now()): void {
	const signed: SignedTraveler = {
		...traveler,
		issuedAt: now,
		signature: sign(traveler, now),
	}
	requestContext.set(TRAVELER_KEY, signed)
}

/**
 * The traveler of a run, or nothing when this server did not decide on one.
 *
 * Work that waited more than a day, such as a background job picked up after
 * an outage, keeps its traveler as long as `stillKnown` says the person is
 * still on the roster. Without `stillKnown` a traveler ends after a day.
 */
export function getTraveler(requestContext: RequestContext, now = Date.now(), stillKnown?: (personId: string) => boolean): Traveler | undefined {
	const found = requestContext.get(TRAVELER_KEY) as Partial<SignedTraveler> | undefined
	if (!found || typeof found.signature !== 'string' || typeof found.issuedAt !== 'number' || !Array.isArray(found.tripIds))
		return undefined
	const { issuedAt, signature, ...traveler } = found as SignedTraveler
	const expected = Buffer.from(sign(traveler, issuedAt))
	const given = Buffer.from(signature)
	if (given.length !== expected.length || !timingSafeEqual(given, expected))
		return undefined
	const age = now - issuedAt
	// A traveler from the future was not made by a clock this deployment trusts.
	if (age < -CLOCK_SKEW_MS)
		return undefined
	if (age <= FRESH_MS)
		return traveler
	return age <= MAX_AGE_MS && stillKnown?.(traveler.personId)
		? traveler
		: undefined
}

/**
 * The traveler a peer agent works for when asked for help: the same person,
 * narrowed to one of the asker's trips or to none. Nothing when the trip is
 * not one the asker may work on.
 */
export function narrowTraveler(traveler: Traveler, tripId: string | undefined): Traveler | undefined {
	if (tripId !== undefined && !traveler.tripIds.includes(tripId))
		return undefined
	return tripId === undefined
		? {
				personId: traveler.personId,
				name: traveler.name,
				place: 'dm',
				tripIds: [],
			}
		: {
				personId: traveler.personId,
				name: traveler.name,
				place: 'trip',
				tripId,
				tripIds: [tripId],
			}
}

/**
 * Decide whether a Discord message may start a run, and for whom.
 *
 * Writing in a shared forum's post makes the person a member of that trip:
 * everyone who can see that forum is trusted with its trips.
 */
export async function decideAccess(incoming: IncomingMessage, roster: Roster, store: TripStore): Promise<Access> {
	const person = roster.people.find(p => p.discordId === incoming.discordUserId)
	if (!person) {
		return {
			allowed: false,
			reason: 'unknown-person',
			message: 'I only work for people who have been added to this travel group. Ask its owner to add you.',
		}
	}
	const who = { personId: person.id, name: person.name }

	if (incoming.isDM) {
		return {
			allowed: true,
			traveler: { ...who, place: 'dm', tripIds: await store.tripIdsOf(person.id) },
		}
	}

	// A post's id is `discord:<server>:<forum>:<post>`. When Discord could not say
	// which forum a thread is in, the forum part is missing, and the message is
	// refused like any other place that is not a known forum.
	const [, , channelId, postId] = incoming.threadId.split(':')
	const forum = roster.forums.find(f => f.channelId === channelId)
	if (!forum || !postId) {
		return {
			allowed: false,
			reason: 'not-a-trip-place',
			message: 'I work in direct messages and in the posts of the trip forums. Ask me there.',
		}
	}

	if (forum.kind === 'private' && forum.ownerId !== person.id) {
		return {
			allowed: false,
			reason: 'private-forum',
			message: 'This forum belongs to someone else, so I can\'t help with its trips here.',
		}
	}

	const trip = await store.tripForPost(forum.channelId, postId)
	await store.addMember(trip.id, person.id)
	return {
		allowed: true,
		traveler: {
			...who,
			place: 'trip',
			tripId: trip.id,
			tripIds: [trip.id],
		},
	}
}

/** Who owns the memory of a conversation: the trip in a post, the person in a DM. */
export function memoryOwner(traveler: Traveler): string {
	return traveler.place === 'trip'
		? `trip:${traveler.tripId}`
		: `person:${traveler.personId}`
}
