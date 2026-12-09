import type { RecordKnowledge } from '../record'
import { describe, expect, it, vi } from 'vitest'
import * as record from '../record'

function standIn() {
	const upsertPage = vi.fn(async (_input: { scope: string, path: string, name: string, body?: string, author?: string }) => ({
		page: { id: 'page-1' },
		status: 'created' as const,
	}))
	const addNote = vi.fn(async (_input: { scope: string, path: string, text: string, author?: string }) => ({ id: 'note-1' }))
	return {
		upsertPage,
		addNote,
		knowledge: { upsertPage, addNote } as unknown as RecordKnowledge,
	}
}

describe('a trip\'s record in Knowledge', () => {
	it('builds the address from the organization and the trip id', async () => {
		const { knowledge, upsertPage } = standIn()
		const saved = await record.tripRecord(knowledge, 'org1').saveTripPage('t1', 'plan', 'The plan.')
		expect(saved).toEqual({ status: 'saved', pageId: 'page-1' })
		expect(upsertPage).toHaveBeenCalledExactlyOnceWith({
			scope: 'trip:org1:t1',
			path: 'plan',
			name: 'Plan',
			body: 'The plan.\n\nPart of the trip [[trip:org1:t1]].',
			author: 'fleet',
		})
	})

	it('adds a note to a page of the trip that is there, without touching its body', async () => {
		const { knowledge, upsertPage, addNote } = standIn()
		upsertPage.mockResolvedValueOnce({
			page: { id: 'page-1' },
			status: 'unchanged' as never,
		})
		const noted = await record.tripRecord(knowledge, 'org1').noteOnTrip('t1', 'conditions', 'Rain now forecast for 2027-03-14.')
		expect(noted).toEqual({ status: 'saved', pageId: 'page-1' })
		expect(upsertPage).toHaveBeenCalledExactlyOnceWith({
			scope: 'trip:org1:t1',
			path: 'conditions',
			name: 'Conditions',
			author: 'fleet',
		})
		expect(addNote).toHaveBeenCalledExactlyOnceWith({
			scope: 'trip:org1:t1',
			path: 'conditions',
			text: 'Rain now forecast for 2027-03-14.',
			author: 'fleet',
		})
	})

	it('gives a page it makes for a note the link back to the trip page', async () => {
		const { knowledge, upsertPage, addNote } = standIn()
		await record.tripRecord(knowledge, 'org1').noteOnTrip('t1', 'conditions', 'Rain.')
		expect(upsertPage).toHaveBeenCalledTimes(2)
		expect(upsertPage).toHaveBeenLastCalledWith({
			scope: 'trip:org1:t1',
			path: 'conditions',
			name: 'Conditions',
			body: 'Part of the trip [[trip:org1:t1]].',
			author: 'fleet',
		})
		expect(addNote).toHaveBeenCalledOnce()
	})

	it('does nothing without Knowledge, and says so once', async () => {
		const log = vi.fn()
		const none = record.tripRecord(undefined, 'org1', log)
		expect(await none.saveTripPage('t1', 'plan', 'The plan.')).toBeUndefined()
		expect(await none.noteOnTrip('t1', 'conditions', 'Rain.')).toBeUndefined()
		expect(log).toHaveBeenCalledTimes(1)
	})

	it('does nothing without an organization', async () => {
		const { knowledge, upsertPage } = standIn()
		expect(await record.tripRecord(knowledge, undefined).saveTripPage('t1', 'plan', 'The plan.')).toBeUndefined()
		expect(upsertPage).not.toHaveBeenCalled()
	})

	it('answers a failed write with an error value, not a throw', async () => {
		const { knowledge, upsertPage, addNote } = standIn()
		upsertPage.mockRejectedValueOnce(new Error('503 snapshot_unavailable'))
		const trip = record.tripRecord(knowledge, 'org1')
		expect(await trip.saveTripPage('t1', 'plan', 'The plan.')).toEqual({ status: 'error', errorMessage: '503 snapshot_unavailable' })
		addNote.mockRejectedValueOnce(new Error('too long'))
		expect(await trip.noteOnTrip('t1', 'conditions', 'Rain.')).toEqual({ status: 'error', errorMessage: 'too long' })
	})

	it.each([
		['t1:edit', 'plan'],
		['t1#plan', 'plan'],
		['', 'plan'],
		['t1', 'plan/../../other'],
		['t1', 'a#b'],
	])('refuses the trip %j with the page %j, which would address something else', async (tripId, page) => {
		const { knowledge, upsertPage, addNote } = standIn()
		const trip = record.tripRecord(knowledge, 'org1')
		expect(await trip.saveTripPage(tripId, page, 'x')).toMatchObject({ status: 'error' })
		expect(await trip.noteOnTrip(tripId, page, 'x')).toMatchObject({ status: 'error' })
		expect(upsertPage).not.toHaveBeenCalled()
		expect(addNote).not.toHaveBeenCalled()
	})

	it('exports nothing that takes a scope address: one maker, whose functions take a trip id', () => {
		expect(Object.keys(record)).toEqual(['tripRecord'])
		const trip = record.tripRecord(undefined, undefined)
		expect(Object.keys(trip).sort()).toEqual(['noteOnTrip', 'saveTripPage'])
	})
})
