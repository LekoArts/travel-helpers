import type { Client } from '@libsql/client'

/** Remembers which scout findings a trip was already told about. */
export interface FindingLedger {
	/** The keys among `keys` that this trip was not told about yet. */
	unseen: (tripId: string, agentId: string, keys: string[]) => Promise<string[]>
	/** Record findings as told. Call only after they were handed over. */
	markTold: (tripId: string, agentId: string, keys: string[]) => Promise<void>
}

export function createDatabaseFindingLedger(client: Client, now: () => number = Date.now): FindingLedger {
	let ready: Promise<unknown> | undefined
	const prepare = () => ready ??= client.execute(
		'CREATE TABLE IF NOT EXISTS scout_findings (trip_id TEXT NOT NULL, agent_id TEXT NOT NULL, key TEXT NOT NULL, told_at INTEGER NOT NULL, PRIMARY KEY (trip_id, agent_id, key))',
	).catch((error) => {
		ready = undefined
		throw error
	})

	return {
		async unseen(tripId, agentId, keys) {
			await prepare()
			const { rows } = await client.execute({
				sql: 'SELECT key FROM scout_findings WHERE trip_id = ? AND agent_id = ?',
				args: [tripId, agentId],
			})
			const told = new Set(rows.map(row => String(row.key)))
			return [
				...new Set(keys),
			].filter(key => !told.has(key))
		},
		async markTold(tripId, agentId, keys) {
			await prepare()
			if (keys.length === 0)
				return
			await client.batch(keys.map(key => ({
				sql: 'INSERT INTO scout_findings (trip_id, agent_id, key, told_at) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING',
				args: [
					tripId,
					agentId,
					key,
					now(),
				],
			})), 'write')
		},
	}
}
