import type { Client } from '@libsql/client'

/** Long enough for a deploy, when the old and the new server both run. */
const KEEP_MS = 24 * 60 * 60 * 1000

/**
 * Lets one server take a chat message. The channel layer drops a message it
 * saw before, but only within one server: while a deploy swaps servers, both
 * get the message and both would start a run.
 *
 * This is one taker per message, not one answer: a server that takes a message
 * and is stopped before it replies leaves the message unanswered.
 */
export interface MessageClaims {
	/** True for the first server to ask about this message, false for every later one. */
	claim: (platform: string, messageId: string) => Promise<boolean>
}

export function createDatabaseMessageClaims(client: Client, now: () => number = Date.now): MessageClaims {
	let ready: Promise<unknown> | undefined
	const prepare = () => ready ??= client.batch([
		'CREATE TABLE IF NOT EXISTS answered_messages (id TEXT PRIMARY KEY, at INTEGER NOT NULL)',
		'CREATE INDEX IF NOT EXISTS answered_messages_at ON answered_messages (at)',
	], 'write').catch((error) => {
		ready = undefined
		throw error
	})
	// Old claims are dropped at most once an hour, and the message does not wait for it.
	let tidiedAt: number | undefined
	const tidy = () => {
		if (tidiedAt !== undefined && now() - tidiedAt < 60 * 60 * 1000)
			return
		tidiedAt = now()
		client.execute({
			sql: 'DELETE FROM answered_messages WHERE at < ?',
			args: [now() - KEEP_MS],
		}).catch(() => {
			tidiedAt = undefined
		})
	}

	return {
		async claim(platform, messageId) {
			await prepare()
			const { rowsAffected } = await client.execute({
				sql: 'INSERT INTO answered_messages (id, at) VALUES (?, ?) ON CONFLICT (id) DO NOTHING',
				args: [
					`${platform}:${messageId}`,
					now(),
				],
			})
			if (rowsAffected > 0)
				tidy()
			return rowsAffected > 0
		},
	}
}
