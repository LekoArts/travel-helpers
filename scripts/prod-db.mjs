// Run something against the production database with credentials read fresh from the platform.
// The platform hands a deploy a new token, so a token kept in a file stops working after the next deploy.
// The credentials stay in this process and its child; nothing is written to disk.
//
// node scripts/prod-db.mjs sql "select * from provider_calls where day = date('now')"
// node scripts/prod-db.mjs <command> [args…]    -> runs it with TURSO_DATABASE_URL and TURSO_AUTH_TOKEN set
import { execFileSync, spawnSync } from 'node:child_process'
import process from 'node:process'
import { createClient } from '@libsql/client'

const DATABASE = 'travel-helpers-turso'

const shown = JSON.parse(execFileSync('npx', [
	'mastra',
	'env',
	'db',
	'show',
	DATABASE,
	'--show-secrets',
	'--json',
], {
	encoding: 'utf8',
	stdio: ['ignore', 'pipe', 'inherit'],
}))
const env = Object.fromEntries(shown.connection.envVars.map(({ name, value }) => [name, value]))
if (!env.TURSO_DATABASE_URL || !env.TURSO_AUTH_TOKEN)
	throw new Error(`The platform gave no connection for ${DATABASE}`)

const [command, ...args] = process.argv.slice(2)
if (!command) {
	console.log('usage: sql "<statement>" | <command> [args…]')
}
else if (command === 'sql') {
	const client = createClient({ url: env.TURSO_DATABASE_URL, authToken: env.TURSO_AUTH_TOKEN })
	const { rows } = await client.execute(args.join(' '))
	console.table(rows)
}
else {
	const { status } = spawnSync(command, args, {
		stdio: 'inherit',
		env: {
			...process.env,
			...env,
		},
	})
	process.exitCode = status ?? 1
}
