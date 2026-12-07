import { describe, expect, it, vi } from 'vitest'
import { CUT_OFF, tellCutOff, working } from '../cut-off'

function conversation(id: string) {
	return {
		id,
		post: vi.fn(async (_text: string) => undefined),
	}
}

describe('telling a conversation its answer was cut off', () => {
	it('tells each conversation with work going once, and none whose work ended', async () => {
		const trip = conversation('trip')
		const dm = conversation('dm')
		const quiet = conversation('quiet')
		working(trip)
		working({ id: 'trip', post: trip.post })
		working(dm)
		working(quiet)()

		expect(await tellCutOff(() => {})).toBe(2)
		expect(trip.post.mock.calls).toEqual([
			[CUT_OFF],
		])
		expect(dm.post.mock.calls).toEqual([
			[CUT_OFF],
		])
		expect(quiet.post).not.toHaveBeenCalled()
		expect(await tellCutOff(() => {})).toBe(0)
	})

	it('keeps a conversation busy until its last piece of work ends, however often one is marked done', async () => {
		const trip = conversation('trip-2')
		const run = working(trip)
		const plan = working(trip)
		run()
		run()

		expect(await tellCutOff(() => {})).toBe(1)
		plan()
		expect(await tellCutOff(() => {})).toBe(0)
	})

	it('reports a post that fails and still tells the others', async () => {
		const failing = {
			id: 'down',
			post: vi.fn(async () => { throw new Error('Discord is down') }),
		}
		const fine = conversation('fine')
		working(failing)
		working(fine)
		const errors: unknown[] = []

		await tellCutOff(error => errors.push(error))

		expect(errors).toHaveLength(1)
		expect(fine.post).toHaveBeenCalledOnce()
	})
	it('shares the conversations with work going across reloads of the module, as the one listener sees them', async () => {
		vi.resetModules()
		const reloaded = await import('../cut-off')
		const trip = conversation('reloaded')
		reloaded.working(trip)

		expect(await tellCutOff(() => {})).toBe(1)
		expect(trip.post).toHaveBeenCalledOnce()
	})
})
