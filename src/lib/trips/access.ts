import type { RequestContext } from '@mastra/core/request-context'
import type { Roster } from './roster'
import type { TripStore } from './store'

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
/** Travelers this server decided on. A look-alike sent in an API request is not in here. */
const decided = new WeakSet<Traveler>()

/** Put the traveler on a run's request context. Only the channel gate calls this. */
export function setTraveler(requestContext: RequestContext, traveler: Traveler): void {
	decided.add(traveler)
	requestContext.set(TRAVELER_KEY, traveler)
}

/** The traveler of a run, or nothing when this server did not decide on one. */
export function getTraveler(requestContext: RequestContext): Traveler | undefined {
	const traveler = requestContext.get(TRAVELER_KEY) as Traveler | undefined
	return traveler && decided.has(traveler)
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
	const narrowed: Traveler = tripId === undefined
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
	decided.add(narrowed)
	return narrowed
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
