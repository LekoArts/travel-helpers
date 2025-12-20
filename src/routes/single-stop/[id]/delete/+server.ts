import type { RequestHandler } from './$types'
import { deleteTrip } from '$lib/server/db/trips'
import { error, json } from '@sveltejs/kit'

export const POST: RequestHandler = async ({ params }) => {
	const { id } = params

	if (!id) {
		error(400, 'Invalid trip ID')
	}

	try {
		await deleteTrip(id)
		return json({ success: true })
	}
	catch (err) {
		console.error('Failed to delete trip:', err)
		error(500, 'Failed to delete trip')
	}
}
