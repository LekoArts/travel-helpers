import type { SidebarItem } from '$lib/types'

export async function load({ params }: { params: { id: string } }) {
	const items: SidebarItem[] = []

	if (params.id !== 'new') {
		// Fetch thread data from storage
	}

	return {
		threadId: params.id,
		items,
	}
}
