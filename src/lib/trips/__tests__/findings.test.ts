import { createClient } from '@libsql/client'
import { describe, expect, it } from 'vitest'
import { createDatabaseFindingLedger } from '../findings'

const ledger = () => createDatabaseFindingLedger(createClient({ url: ':memory:' }))

describe('the finding ledger', () => {
	it('calls everything unseen until it was told', async () => {
		const findings = ledger()

		expect(await findings.unseen('t1', 'concert-scout', ['a', 'b', 'a'])).toEqual(['a', 'b'])

		await findings.markTold('t1', 'concert-scout', ['a'])

		expect(await findings.unseen('t1', 'concert-scout', ['a', 'b'])).toEqual(['b'])
	})

	it('keeps trips and agents apart', async () => {
		const findings = ledger()
		await findings.markTold('t1', 'concert-scout', ['a'])

		expect(await findings.unseen('t2', 'concert-scout', ['a'])).toEqual(['a'])
		expect(await findings.unseen('t1', 'deal-watch', ['a'])).toEqual(['a'])
	})

	it('accepts being told the same finding twice', async () => {
		const findings = ledger()
		await findings.markTold('t1', 'deal-watch', ['a'])
		await findings.markTold('t1', 'deal-watch', ['a', 'b'])

		expect(await findings.unseen('t1', 'deal-watch', ['a', 'b', 'c'])).toEqual(['c'])
	})
})
