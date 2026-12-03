import process from 'node:process'

/** Where the project's database lives: Turso when configured, otherwise a local file. */
export const databaseConfig = {
	url: process.env.TURSO_DATABASE_URL || 'file:./mastra.db',
	authToken: process.env.TURSO_AUTH_TOKEN || undefined,
}
