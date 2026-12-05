import type { z } from 'zod'
import type { LookupOptions } from '../cache'
import { httpFailure, LookupError, lookups, namedFailure } from '../cache'

/** The default wait for one provider answer. */
const TIMEOUT_MS = 15_000

export interface JsonRequest<T> {
	/** The provider name used for cache keys, caps and error labels. */
	provider: string
	url: string | URL
	/** Checked before an answer is used or stored. */
	schema: z.ZodType<T>
	init?: RequestInit
	timeoutMs?: number
	/** What a traveler reads when the provider's answer cannot be read. */
	invalidMessage?: string
}

export interface CachedJsonRequest<T> extends JsonRequest<T> {
	key: string
	maxAgeMs: number
	options?: LookupOptions
}

export interface CachedJson<T> {
	data: T
	/** When the provider answered. Kept as it was when a stored copy is read. */
	retrievedAt: string
}

function invalid(provider: string, message?: string): LookupError {
	return new LookupError('upstream-invalid', provider, message ?? `${provider} gave an answer that cannot be read`)
}

async function requestJson<T>(request: JsonRequest<T>, nullOn404: boolean, rawConnectionError = false): Promise<T | null> {
	const timeout = AbortSignal.timeout(request.timeoutMs ?? TIMEOUT_MS)
	const signal = request.init?.signal
		? AbortSignal.any([request.init.signal, timeout])
		: timeout

	let res: Response
	try {
		res = await fetch(request.url, {
			...request.init,
			signal,
		})
	}
	catch (error) {
		// The cache retries this exact error, so the cached path must see it
		// unchanged; a standalone caller gets the provider-labelled failure.
		if (rawConnectionError && error instanceof TypeError && error.message === 'fetch failed')
			throw error
		throw namedFailure(error, request.provider)
	}

	if (res.status === 404 && nullOn404)
		return null
	if (!res.ok)
		throw httpFailure(request.provider, res.status, `${request.provider} request failed (${res.status})`)

	let body: unknown
	try {
		body = await res.json()
	}
	catch {
		throw invalid(request.provider, request.invalidMessage)
	}

	const checked = request.schema.safeParse(body)
	if (!checked.success)
		throw invalid(request.provider, request.invalidMessage)
	return checked.data
}

/** One provider JSON answer, checked against its shape. A failed request is a `LookupError` where code can act on it. */
export function fetchJson<T>(request: JsonRequest<T>): Promise<T> {
	return requestJson(request, false) as Promise<T>
}

/** As `fetchJson`, but a 404 is "the provider does not know it" rather than a failure. */
export function fetchJsonOrNull<T>(request: JsonRequest<T>): Promise<T | null> {
	return requestJson(request, true)
}

/** As `fetchJson`, kept in the shared cache and counted against the provider's cap. */
export function cachedJson<T>(request: CachedJsonRequest<T>): Promise<CachedJson<T>> {
	return cached(request, false) as Promise<CachedJson<T>>
}

/** As `cachedJson`, but a 404 is stored as "no answer" and read back as `null`. */
export function cachedJsonOrNull<T>(request: CachedJsonRequest<T>): Promise<CachedJson<T | null>> {
	return cached(request, true)
}

function cached<T>(request: CachedJsonRequest<T>, nullOn404: boolean): Promise<CachedJson<T | null>> {
	return lookups.cached(request.provider, request.key, request.maxAgeMs, async () => ({
		data: await requestJson(request, nullOn404, true),
		retrievedAt: new Date().toISOString(),
	}), request.options)
}
