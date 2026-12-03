import type { Client } from '@libsql/client'
import type { Roster } from '../roster'
import { createClient } from '@libsql/client'
import { RequestContext } from '@mastra/core/request-context'
import { describe, expect, it, vi } from 'vitest'
import { decideAccess, getTraveler, memoryOwner, narrowTraveler, setTraveler } from '../access'
import { parseRoster } from '../roster'
import { createDatabaseTripStore } from '../store'

const roster: Roster = {
	people: [
		{ id: 'alice', name: 'Alice', discordId: '1' },
		{ id: 'bob', name: 'Bob', discordId: '2' },
	],
	forums: [
		{ channelId: 'shared', kind: 'shared' },
		{ channelId: 'alices', kind: 'private', ownerId: 'alice' },
	],
}

const store = () => createDatabaseTripStore(createClient({ url: ':memory:' }))
function inPost(forum: string, post: string, discordUserId: string) {
	return {
		threadId: `discord:guild:${forum}:${post}`,
		isDM: false,
		discordUserId,
	}
}

describe('decideAccess', () => {
	it('refuses a Discord account that is not on the roster, everywhere', async () => {
		const trips = store()
		const dm = await decideAccess({ threadId: 'discord:@me:9', isDM: true, discordUserId: '666' }, roster, trips)
		const post = await decideAccess(inPost('shared', 'p1', '666'), roster, trips)

		expect(dm).toMatchObject({ allowed: false, reason: 'unknown-person' })
		expect(post).toMatchObject({ allowed: false, reason: 'unknown-person' })
	})

	it('creates no trip and no membership for a refused sender', async () => {
		const client = createClient({ url: ':memory:' })
		const trips = createDatabaseTripStore(client)
		await decideAccess(inPost('alices', 'p1', '2'), roster, trips)
		await decideAccess(inPost('shared', 'p2', '666'), roster, trips)
		await trips.tripIdsOf('alice')

		const stored = await client.execute('SELECT (SELECT count(*) FROM trips) AS trips, (SELECT count(*) FROM trip_members) AS members')
		expect(stored.rows[0]).toMatchObject({ trips: 0, members: 0 })
	})

	it('refuses a known person in someone else\'s private forum', async () => {
		const access = await decideAccess(inPost('alices', 'p1', '2'), roster, store())

		expect(access).toMatchObject({ allowed: false, reason: 'private-forum' })
	})

	it('turns a forum post into one trip, however many messages arrive', async () => {
		const trips = store()
		const [first, second] = await Promise.all([
			decideAccess(inPost('alices', 'p1', '1'), roster, trips),
			decideAccess(inPost('alices', 'p1', '1'), roster, trips),
		])

		expect(first).toMatchObject({
			allowed: true,
			traveler: { personId: 'alice', place: 'trip' },
		})
		expect(first.allowed && second.allowed && first.traveler.tripId).toBe(second.allowed && second.traveler.tripId)
		expect(await trips.tripIdsOf('alice')).toHaveLength(1)
	})

	it('limits a trip run to that trip, and keeps different posts apart', async () => {
		const trips = store()
		const lisbon = await decideAccess(inPost('shared', 'lisbon', '1'), roster, trips)
		const tokyo = await decideAccess(inPost('shared', 'tokyo', '1'), roster, trips)

		expect(lisbon.allowed && lisbon.traveler.tripIds).toEqual([lisbon.allowed && lisbon.traveler.tripId])
		expect(lisbon.allowed && lisbon.traveler.tripId).not.toBe(tokyo.allowed && tokyo.traveler.tripId)
	})

	it('makes a person a member of a shared trip by writing in its post', async () => {
		const trips = store()
		const alice = await decideAccess(inPost('shared', 'p1', '1'), roster, trips)
		const tripId = alice.allowed ? alice.traveler.tripId! : ''

		expect(await trips.isMember(tripId, 'bob')).toBe(false)
		await decideAccess(inPost('shared', 'p1', '2'), roster, trips)
		expect(await trips.isMember(tripId, 'bob')).toBe(true)
		expect(await trips.membersOf(tripId)).toContain('bob')
	})

	it('gives a DM all of the person\'s trips and nobody else\'s', async () => {
		const trips = store()
		const shared = await decideAccess(inPost('shared', 'p1', '1'), roster, trips)
		const solo = await decideAccess(inPost('alices', 'p2', '1'), roster, trips)
		await decideAccess(inPost('shared', 'p3', '2'), roster, trips)

		const dm = await decideAccess({ threadId: 'discord:@me:9', isDM: true, discordUserId: '1' }, roster, trips)
		const expected = [shared, solo].map(a => a.allowed && a.traveler.tripId).sort()

		expect(dm).toMatchObject({
			allowed: true,
			traveler: { place: 'dm', personId: 'alice' },
		})
		expect(dm.allowed && [...dm.traveler.tripIds].sort()).toEqual(expected)
	})

	it('refuses a known person anywhere that is not a DM or a forum post', async () => {
		const trips = store()
		const channel = await decideAccess({ threadId: 'discord:guild:general', isDM: false, discordUserId: '1' }, roster, trips)
		const thread = await decideAccess({ threadId: 'discord:guild:general:t1', isDM: false, discordUserId: '1' }, roster, trips)

		expect(channel).toMatchObject({ allowed: false, reason: 'not-a-trip-place' })
		expect(thread).toMatchObject({ allowed: false, reason: 'not-a-trip-place' })
	})

	it('refuses a private-forum post whose forum Discord could not name', async () => {
		// The adapter then reports `discord:<server>:<post>` with no forum part.
		const access = await decideAccess({ threadId: 'discord:guild:p1', isDM: false, discordUserId: '2' }, roster, store())

		expect(access).toMatchObject({ allowed: false, reason: 'not-a-trip-place' })
	})
})

describe('the trip store', () => {
	it('recovers when the database was unreachable on first use', async () => {
		const client = createClient({ url: ':memory:' })
		const batch = vi.spyOn(client, 'batch').mockRejectedValueOnce(new Error('offline'))
		const trips = createDatabaseTripStore(client as Client)

		await expect(trips.tripIdsOf('alice')).rejects.toThrow('offline')
		expect(await trips.tripIdsOf('alice')).toEqual([])
		expect(batch).toHaveBeenCalledTimes(2)
	})
})

describe('the traveler on a request context', () => {
	const traveler = {
		personId: 'alice',
		name: 'Alice',
		place: 'trip' as const,
		tripId: 't1',
		tripIds: ['t1'],
	}

	it('is returned when the server set it', () => {
		const context = new RequestContext()
		setTraveler(context, traveler)

		expect(getTraveler(context)).toEqual(traveler)
	})

	it('survives being saved as JSON and restored', () => {
		const context = new RequestContext()
		setTraveler(context, traveler)
		const restored = new RequestContext()
		restored.set('traveler', JSON.parse(JSON.stringify(context.get('traveler'))))

		expect(getTraveler(restored)).toEqual(traveler)
	})

	it('is ignored when something else wrote a look-alike under the same key', () => {
		const context = new RequestContext()
		context.set('traveler', { ...traveler })
		const forged = new RequestContext()
		forged.set('traveler', {
			...traveler,
			issuedAt: Date.now(),
			signature: 'f'.repeat(64),
		})

		expect(getTraveler(context)).toBeUndefined()
		expect(getTraveler(forged)).toBeUndefined()
	})

	it('is ignored when a signed one was changed to reach another trip', () => {
		const context = new RequestContext()
		setTraveler(context, traveler)
		context.set('traveler', {
			...context.get('traveler') as object,
			tripId: 't9',
			tripIds: ['t9'],
		})

		expect(getTraveler(context)).toBeUndefined()
	})

	it('is ignored once it is more than a day old', () => {
		const context = new RequestContext()
		setTraveler(context, traveler, 0)

		expect(getTraveler(context, 23 * 60 * 60 * 1000)).toEqual(traveler)
		expect(getTraveler(context, 25 * 60 * 60 * 1000)).toBeUndefined()
	})

	it('outlives a day while its person is still on the roster, as background work picked up late needs', () => {
		const context = new RequestContext()
		setTraveler(context, traveler, 0)
		const day = 24 * 60 * 60 * 1000

		expect(getTraveler(context, 3 * day, id => id === 'alice')).toEqual(traveler)
		expect(getTraveler(context, 3 * day, () => false)).toBeUndefined()
		expect(getTraveler(context, 31 * day, () => true)).toBeUndefined()
	})

	it('is ignored when it claims to be from the future', () => {
		const context = new RequestContext()
		setTraveler(context, traveler, 60 * 60 * 1000)

		expect(getTraveler(context, 0, () => true)).toBeUndefined()
		expect(getTraveler(context, 59 * 60 * 1000, () => true)).toEqual(traveler)
	})

	it('still needs a true signature when it is old', () => {
		const context = new RequestContext()
		setTraveler(context, traveler, 0)
		context.set('traveler', {
			...context.get('traveler') as object,
			tripId: 't9',
			tripIds: ['t9'],
		})

		expect(getTraveler(context, 3 * 24 * 60 * 60 * 1000, () => true)).toBeUndefined()
	})
})

describe('parseRoster', () => {
	it('lets nobody in when no roster is set', () => {
		expect(parseRoster(undefined)).toEqual({ people: [], forums: [] })
		expect(parseRoster('  ')).toEqual({ people: [], forums: [] })
	})

	it('reads people and forums', () => {
		const parsed = parseRoster(JSON.stringify({
			people: [
				{ id: 'alice', name: 'Alice', discordId: '1' },
			],
			forums: [
				{ channelId: '10', kind: 'shared' },
				{ channelId: '11', kind: 'private', ownerId: 'alice' },
			],
		}))

		expect(parsed.people).toHaveLength(1)
		expect(parsed.forums).toHaveLength(2)
	})

	it('stops on a roster it cannot fully understand', () => {
		const person = { id: 'alice', name: 'Alice', discordId: '1' }

		expect(() => parseRoster('{not json')).toThrow()
		expect(() => parseRoster(JSON.stringify({
			people: [
				{ id: 'alice' },
			],
			forums: [],
		}))).toThrow()
		expect(() => parseRoster(JSON.stringify({
			people: [
				person,
				{ ...person, id: 'al' },
			],
			forums: [],
		}))).toThrow(/more than once/)
		expect(() => parseRoster(JSON.stringify({
			people: [person],
			forums: [
				{ channelId: '11', kind: 'private', ownerId: 'bob' },
			],
		}))).toThrow(/not in people/)
	})
})

describe('memoryOwner', () => {
	it('gives a post\'s memory to the trip and a DM\'s to the person', () => {
		const who = { personId: 'alice', name: 'Alice' }

		expect(memoryOwner({
			...who,
			place: 'trip',
			tripId: 't1',
			tripIds: ['t1'],
		})).toBe('trip:t1')
		expect(memoryOwner({
			...who,
			place: 'dm',
			tripIds: ['t1'],
		})).toBe('person:alice')
	})
})

describe('narrowTraveler', () => {
	const inDm = {
		personId: 'alice',
		name: 'Alice',
		place: 'dm' as const,
		tripIds: ['t1', 't2'],
	}

	it('narrows a DM to one of the person\'s trips', () => {
		expect(narrowTraveler(inDm, 't2')).toEqual({
			personId: 'alice',
			name: 'Alice',
			place: 'trip',
			tripId: 't2',
			tripIds: ['t2'],
		})
	})

	it('refuses a trip the asker may not work on', () => {
		expect(narrowTraveler(inDm, 't9')).toBeUndefined()
		expect(narrowTraveler({
			...inDm,
			place: 'trip',
			tripId: 't1',
			tripIds: ['t1'],
		}, 't2')).toBeUndefined()
	})

	it('carries no trip when none is named', () => {
		expect(narrowTraveler(inDm, undefined)).toEqual({
			personId: 'alice',
			name: 'Alice',
			place: 'dm',
			tripIds: [],
		})
	})
})
