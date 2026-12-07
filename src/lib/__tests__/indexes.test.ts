import type { Client } from '@libsql/client'
import { createClient } from '@libsql/client'
import { describe, expect, it } from 'vitest'
import { createLookupCache } from '../cache'
import { createDatabaseMessageClaims } from '../trips/messages'
import { createDatabasePlanStore } from '../trips/plans'
import { createDatabaseTripStore } from '../trips/store'

/** How SQLite would run a statement: a full scan reads `SCAN <table>` with no index named. */
async function planOf(client: Client, sql: string): Promise<string> {
	const { rows } = await client.execute(`EXPLAIN QUERY PLAN ${sql}`)
	return rows.map(row => String(row.detail)).join('\n')
}

describe('the lookups made on every message or cleanup', () => {
	it('find their rows by index, not by reading the whole table', async () => {
		const client = createClient({ url: ':memory:' })
		const trips = createDatabaseTripStore(client)
		await trips.tripIdsOf('someone')
		await createDatabaseMessageClaims(client).claim('discord', '1')
		await createDatabasePlanStore(client).find('none')
		await createLookupCache(client).cached('test', 'key', 1000, async () => 1)

		expect(await planOf(client, 'SELECT trip_id FROM trip_members WHERE person_id = \'x\' ORDER BY trip_id')).toContain('trip_members_person')
		expect(await planOf(client, 'DELETE FROM answered_messages WHERE at < 1')).toContain('answered_messages_at')
		expect(await planOf(client, 'DELETE FROM checked_plans WHERE made_at < 1')).toContain('checked_plans_made')
		expect(await planOf(client, 'DELETE FROM lookup_cache WHERE expires_at < 1')).toContain('lookup_cache_expires')
	})

	it('gives the same trip to a post however often it is asked, in one round trip', async () => {
		const client = createClient({ url: ':memory:' })
		const trips = createDatabaseTripStore(client)

		const first = await trips.tripForPost('forum', 'post')
		const again = await trips.tripForPost('forum', 'post')

		expect(again).toEqual(first)
		expect((await client.execute('SELECT count(*) AS n FROM trips')).rows[0]!.n).toBe(1)
	})
})
