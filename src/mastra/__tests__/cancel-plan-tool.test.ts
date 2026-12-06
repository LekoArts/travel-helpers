import type { Traveler } from '../../lib/trips/access'
import { RequestContext } from '@mastra/core/request-context'
import { describe, expect, it, vi } from 'vitest'
import { setTraveler } from '../../lib/trips/access'
import { cancelPlanTool } from '../tools/cancel-plan-tool'

const inPost: Traveler = {
	personId: 'alice',
	name: 'Alice',
	place: 'trip',
	tripId: 't1',
	tripIds: ['t1', 't2'],
}

/** A fleet with these plan runs stored as running. */
function fleetWith(runs: { runId: string, resourceId?: string, createdAt: Date }[]) {
	const cancelled: string[] = []
	const listWorkflowRuns = vi.fn(async ({ resourceId }: { resourceId?: string }) => {
		// As storage does: only the runs of the resource asked for.
		const matching = runs.filter(run => run.resourceId === resourceId)
		return { runs: matching, total: matching.length }
	})
	const createRun = vi.fn(async ({ runId }: { runId: string }) => ({
		cancel: vi.fn(async () => {
			cancelled.push(runId)
		}),
	}))
	return {
		mastra: {
			getWorkflow: () => ({ listWorkflowRuns, createRun }),
		},
		cancelled,
		listWorkflowRuns,
	}
}

function cancel(mastra: unknown, traveler?: Traveler) {
	const requestContext = new RequestContext()
	if (traveler)
		setTraveler(requestContext, traveler)
	return cancelPlanTool.execute!({}, { mastra, requestContext } as never) as Promise<{ status: string, errorMessage?: string, result?: { stopped: number } }>
}

const now = () => new Date(Date.now() - 60_000)

describe('cancel_plan', () => {
	it('stops the plan running for this trip and no other', async () => {
		const fleet = fleetWith([
			{
				runId: 'mine',
				resourceId: 'trip:t1',
				createdAt: now(),
			},
			{
				runId: 'other-trip',
				resourceId: 'trip:t2',
				createdAt: now(),
			},
			{
				runId: 'dm',
				resourceId: 'dm:alice',
				createdAt: now(),
			},
		])
		expect(await cancel(fleet.mastra, inPost)).toEqual({
			status: 'success',
			result: { stopped: 1 },
		})
		expect(fleet.cancelled).toEqual(['mine'])
	})

	it('stops the plans of a DM by the person, not a trip', async () => {
		const fleet = fleetWith([
			{
				runId: 'mine',
				resourceId: 'trip:t1',
				createdAt: now(),
			},
			{
				runId: 'dm',
				resourceId: 'dm:alice',
				createdAt: now(),
			},
		])
		expect(await cancel(fleet.mastra, { ...inPost, place: 'dm', tripId: undefined })).toMatchObject({
			result: { stopped: 1 },
		})
		expect(fleet.cancelled).toEqual(['dm'])
	})

	it('says it stopped none when no plan runs, and leaves a dead server\'s run alone', async () => {
		const fleet = fleetWith([
			{
				runId: 'stale',
				resourceId: 'trip:t1',
				createdAt: new Date(Date.now() - 16 * 60_000),
			},
		])
		expect(await cancel(fleet.mastra, inPost)).toEqual({
			status: 'success',
			result: { stopped: 0 },
		})
		expect(fleet.cancelled).toEqual([])
	})

	it('needs a signed traveler', async () => {
		const fleet = fleetWith([
			{
				runId: 'mine',
				resourceId: 'trip:t1',
				createdAt: now(),
			},
		])
		expect(await cancel(fleet.mastra)).toMatchObject({ status: 'error' })
		expect(fleet.listWorkflowRuns).not.toHaveBeenCalled()
	})

	it('says so when a plan could not be stopped', async () => {
		const mastra = {
			getWorkflow: () => ({
				listWorkflowRuns: async () => {
					throw new Error('storage down')
				},
			}),
		}
		expect(await cancel(mastra, inPost)).toMatchObject({
			status: 'error',
			errorMessage: expect.stringContaining('storage down'),
		})
	})
})
