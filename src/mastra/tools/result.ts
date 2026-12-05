import { explain } from '../../lib/travel/errors'

/** The one error shape every tool returns, worded for a traveler. */
export function failure(error: unknown): { status: 'error', errorMessage: string } {
	return {
		status: 'error',
		errorMessage: explain(error),
	}
}

/** A place name the map does not know. */
export function notFound(location: string): { status: 'error', errorMessage: string } {
	return { status: 'error', errorMessage: `Could not find "${location}" on the map` }
}
