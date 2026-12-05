import process from 'node:process'
import { createClient } from '@libsql/client'

/** Where the project's database lives: Turso when configured, otherwise a local file. */
export const databaseConfig = {
	url: process.env.TURSO_DATABASE_URL || 'file:./mastra.db',
	authToken: process.env.TURSO_AUTH_TOKEN || undefined,
}

/** The project database, for the tables this app keeps next to Mastra's own. */
export const database = createClient(databaseConfig)
