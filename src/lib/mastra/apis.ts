import { PUBLIC_MASTRA_API_URL } from '$env/static/public'

async function fetchWrapper(method: 'GET' | 'PATCH' | 'DELETE', url: string, body?: any) {
	const options: RequestInit = {
		method,
		headers: {
			'Content-Type': 'application/json',
		},
	}

	if (body) {
		options.body = JSON.stringify(body)
	}

	const res = await fetch(`${PUBLIC_MASTRA_API_URL}${url}`, options)

	if (!res.ok) {
		const err = await res.text()
		throw new Error(`Failed to ${method} ${url}: ${err}`)
	}

	return {
		success: true,
		result: await res.json(),
	}
}

export async function deleteMemoryThread(threadId: string, agentId: string) {
	return fetchWrapper('DELETE', `/api/memory/threads/${threadId}?agentId=${agentId}`)
}

export async function updateMemoryThread(
	threadId: string,
	agentId: string,
	data: { title?: string; metadata?: Record<string, unknown>; resourceId?: string },
) {
	return fetchWrapper('PATCH', `/api/memory/threads/${threadId}?agentId=${agentId}`, data)
}
