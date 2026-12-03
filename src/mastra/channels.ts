import type { ChannelHandler, ChannelHandlers, ResolveResourceId } from '@mastra/core/channels'
import type { Access } from '../lib/trips/access'
import process from 'node:process'
import { database } from '../lib/db'
import { decideAccess, getTraveler, memoryOwner, setTraveler } from '../lib/trips/access'
import { parseRoster } from '../lib/trips/roster'
import { createDatabaseTripStore } from '../lib/trips/store'
import { ensureScoutSchedule } from './workflows/scout-trip'

const roster = parseRoster(process.env.TRAVEL_ROSTER)
const trips = createDatabaseTripStore(database)

/**
 * Every message passes this gate before an agent runs. A refused sender gets a
 * short reply and no run. An allowed one gets a traveler on the run's request
 * context, which is where memory ownership and Knowledge scopes come from.
 */
const gate: ChannelHandler = async (thread, message, defaultHandler, ctx) => {
	let access: Access
	try {
		access = await decideAccess({
			threadId: thread.id,
			isDM: thread.isDM,
			discordUserId: message.author.userId,
		}, roster, trips)
	}
	catch (error) {
		// Without a decision nobody is let through.
		ctx.mastra?.getLogger().error('Could not decide access for a Discord message', { error })
		await thread.post('Something went wrong on my side before I could read that. Please try again in a moment.')
		return
	}
	if (!access.allowed) {
		await thread.post(access.message)
		return
	}
	setTraveler(ctx.requestContext, access.traveler)
	// Writing in a trip's post keeps its daily scout run going. The answer does not wait for it.
	if (access.traveler.tripId && ctx.mastra) {
		void ensureScoutSchedule(ctx.mastra, access.traveler.tripId).catch(error =>
			ctx.mastra?.getLogger().error('Could not schedule the scouts for a trip', { error }))
	}
	await defaultHandler(thread, message)
}

/**
 * Commands and buttons would start runs that skip the gate, and nothing uses
 * them yet, so they are off.
 */
export const handlers: ChannelHandlers = {
	onDirectMessage: gate,
	onMention: gate,
	onSubscribedMessage: gate,
	onSlashCommand: false,
	onAction: false,
}

/** A trip post's memory belongs to the trip, a DM's to the person. */
export const resolveResourceId: ResolveResourceId = ({ requestContext, defaultResourceId }) => {
	const traveler = getTraveler(requestContext)
	return traveler
		? memoryOwner(traveler)
		: defaultResourceId
}

/** How many people and forums the roster holds, for the startup log. */
export const rosterSize = { people: roster.people.length, forums: roster.forums.length }

/** The forums where the bot answers every message, without an @mention. */
export const forumChannelIds = roster.forums.map(forum => forum.channelId)
