import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { signInDatabase } from '../db'

describe('signInDatabase', () => {
	it('keeps a local sign-in in one file per machine, whichever database file the app uses', () => {
		const home = mkdtempSync(join(tmpdir(), 'sign-in-'))
		const expected = { url: `file:${join(home, '.travel-helpers', 'subscription.db')}` }
		expect(signInDatabase({ url: 'file:./mastra.db' }, home)).toEqual(expected)
		expect(signInDatabase({ url: 'file:/tmp/a-copy.db' }, home)).toEqual(expected)
	})

	it('keeps the sign-in in the shared database on Turso', () => {
		const turso = { url: 'libsql://travel-helpers.turso.io', authToken: 't' }
		expect(signInDatabase(turso, '/nowhere')).toBe(turso)
	})
})
