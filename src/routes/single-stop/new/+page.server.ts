import type { PageServerLoad } from './$types'
import { randomUUID } from 'node:crypto'
import { redirect } from '@sveltejs/kit'

export const load: PageServerLoad = () => {
	const uuid = randomUUID()
	throw redirect(303, `/single-stop/${uuid}`)
}
