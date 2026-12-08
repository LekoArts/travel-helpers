import { mkdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'
import { createClient } from '@libsql/client'

/** Where the project's database lives: Turso when configured, otherwise a local file. */
export const databaseConfig = {
	url: process.env.TURSO_DATABASE_URL || 'file:./mastra.db',
	authToken: process.env.TURSO_AUTH_TOKEN || undefined,
}

/** The project database, for the tables this app keeps next to Mastra's own. */
export const database = createClient(databaseConfig)

/**
 * Where a local subscription sign-in lives: one file per machine, outside the project database.
 * A refresh spends the old refresh token, so a sign-in kept in a copy of the database (a test run,
 * a benchmark) would spend the token the dev server holds and keep the new one only in the copy.
 * On Turso the sign-in stays in the project database, which every server shares.
 */
export function signInDatabase(config: { url: string, authToken?: string } = databaseConfig, home = homedir()) {
	if (!config.url.startsWith('file:'))
		return config
	const folder = join(home, '.travel-helpers')
	mkdirSync(folder, { recursive: true })
	return { url: `file:${join(folder, 'subscription.db')}` }
}
