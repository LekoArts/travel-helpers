import type { Client } from '@libsql/client'
import { randomUUID } from 'node:crypto'

/** One planned trip. It lives in exactly one forum post. */
export interface Trip {
	id: string
	/** The forum channel the post is in. */
	forumId: string
	/** The Discord id of the forum post. */
	postId: string
}

export interface TripStore {
	/** The trip a forum post is about, created on first use. */
	tripForPost: (forumId: string, postId: string) => Promise<Trip>
	/** Add a person to a trip. Adding a member twice changes nothing. */
	addMember: (tripId: string, personId: string) => Promise<void>
	isMember: (tripId: string, personId: string) => Promise<boolean>
	/** The ids of the people on a trip. */
	membersOf: (tripId: string) => Promise<string[]>
	/** Every trip the person takes part in. */
	tripIdsOf: (personId: string) => Promise<string[]>
}

export function createDatabaseTripStore(client: Client): TripStore {
	let ready: Promise<unknown> | undefined
	// A failed attempt is forgotten, so the next message tries again.
	const prepare = () => ready ??= client.batch([
		'CREATE TABLE IF NOT EXISTS trips (id TEXT PRIMARY KEY, forum_id TEXT NOT NULL, post_id TEXT NOT NULL UNIQUE, created_at INTEGER NOT NULL)',
		'CREATE TABLE IF NOT EXISTS trip_members (trip_id TEXT NOT NULL, person_id TEXT NOT NULL, PRIMARY KEY (trip_id, person_id))',
		'CREATE INDEX IF NOT EXISTS trip_members_person ON trip_members (person_id, trip_id)',
	], 'write').catch((error) => {
		ready = undefined
		throw error
	})

	return {
		async tripForPost(forumId, postId) {
			await prepare()
			// Two first messages can arrive together; the unique post id keeps one trip.
			// The update changes nothing; it is there so the trip that was there comes back, in one round trip.
			const { rows } = await client.execute({
				sql: 'INSERT INTO trips (id, forum_id, post_id, created_at) VALUES (?, ?, ?, ?) ON CONFLICT (post_id) DO UPDATE SET post_id = excluded.post_id RETURNING id, forum_id',
				args: [
					randomUUID(),
					forumId,
					postId,
					Date.now(),
				],
			})
			return {
				id: String(rows[0].id),
				forumId: String(rows[0].forum_id),
				postId,
			}
		},
		async addMember(tripId, personId) {
			await prepare()
			await client.execute({
				sql: 'INSERT INTO trip_members (trip_id, person_id) VALUES (?, ?) ON CONFLICT DO NOTHING',
				args: [tripId, personId],
			})
		},
		async isMember(tripId, personId) {
			await prepare()
			const { rows } = await client.execute({
				sql: 'SELECT 1 FROM trip_members WHERE trip_id = ? AND person_id = ?',
				args: [tripId, personId],
			})
			return rows.length > 0
		},
		async membersOf(tripId) {
			await prepare()
			const { rows } = await client.execute({
				sql: 'SELECT person_id FROM trip_members WHERE trip_id = ? ORDER BY person_id',
				args: [tripId],
			})
			return rows.map(row => String(row.person_id))
		},
		async tripIdsOf(personId) {
			await prepare()
			const { rows } = await client.execute({
				sql: 'SELECT trip_id FROM trip_members WHERE person_id = ? ORDER BY trip_id',
				args: [personId],
			})
			return rows.map(row => String(row.trip_id))
		},
	}
}
