import { z } from 'zod'

const personSchema = z.object({
	/** Stable id used in memory and Knowledge scopes. Never reuse or rename one. */
	id: z.string().regex(/^[a-z0-9-]+$/),
	name: z.string().min(1),
	/** The person's Discord user id (Developer Mode → right-click the user → Copy User ID). */
	discordId: z.string().regex(/^\d+$/),
})

/**
 * A Discord forum channel where each post is one trip. Everyone on the roster
 * may plan in a shared forum; a private forum belongs to one person. Who can
 * see a forum is set by hand in Discord.
 */
const forumSchema = z.discriminatedUnion('kind', [
	z.object({
		channelId: z.string().regex(/^\d+$/),
		kind: z.literal('shared'),
	}),
	z.object({
		channelId: z.string().regex(/^\d+$/),
		kind: z.literal('private'),
		ownerId: z.string(),
	}),
])

const rosterSchema = z.object({
	people: z.array(personSchema),
	forums: z.array(forumSchema),
})

export type Person = z.infer<typeof personSchema>
export type Forum = z.infer<typeof forumSchema>
export type Roster = z.infer<typeof rosterSchema>

/**
 * Read who may talk to the fleet, and where, from the `TRAVEL_ROSTER` variable.
 *
 * The roster is kept by hand outside the repository so no personal data lives
 * in source. Without it nobody is let in. A roster that cannot be read stops
 * the server rather than letting it run with a half-understood list.
 */
export function parseRoster(json: string | undefined): Roster {
	if (!json?.trim())
		return { people: [], forums: [] }
	const roster = rosterSchema.parse(JSON.parse(json))
	const unique = (values: string[]) => new Set(values).size === values.length
	if (!unique(roster.people.map(p => p.id)) || !unique(roster.people.map(p => p.discordId)) || !unique(roster.forums.map(f => f.channelId)))
		throw new Error('TRAVEL_ROSTER lists a person id, Discord id or forum more than once.')
	for (const forum of roster.forums) {
		if (forum.kind === 'private' && !roster.people.some(p => p.id === forum.ownerId))
			throw new Error(`TRAVEL_ROSTER: a private forum is owned by "${forum.ownerId}", who is not in people.`)
	}
	return roster
}
