import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createClient } from '@libsql/client'
import { describe, expect, it } from 'vitest'
import { createDatabaseMessageClaims } from '../messages'

const DAY = 24 * 60 * 60 * 1000

describe('message claims', () => {
	it('lets one of two servers answer a message', async () => {
		const folder = mkdtempSync(join(tmpdir(), 'claims-'))
		try {
			const url = `file:${join(folder, 'claims.db')}`
			const first = createDatabaseMessageClaims(createClient({ url }))
			const second = createDatabaseMessageClaims(createClient({ url }))
			expect(await first.claim('discord', 'warm-up')).toBe(true)

			const answers = await Promise.all([
				first.claim('discord', '1'),
				second.claim('discord', '1'),
			])

			expect(answers.filter(Boolean)).toHaveLength(1)
			expect(await second.claim('discord', '2')).toBe(true)
			expect(await first.claim('discord', '2')).toBe(false)
		}
		finally {
			rmSync(folder, { recursive: true, force: true })
		}
	})

	it('keeps platforms apart and forgets after a day', async () => {
		const clock = { now: 0 }
		const client = createClient({ url: ':memory:' })
		const claims = createDatabaseMessageClaims(client, () => clock.now)

		expect(await claims.claim('discord', '1')).toBe(true)
		expect(await claims.claim('slack', '1')).toBe(true)
		clock.now = DAY + 1
		expect(await claims.claim('discord', '2')).toBe(true)

		const { rows } = await client.execute('SELECT id FROM answered_messages')
		expect(rows.map(row => row.id)).toEqual(['discord:2'])
	})
})
