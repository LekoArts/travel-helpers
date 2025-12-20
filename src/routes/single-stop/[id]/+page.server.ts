import type { SidebarItem } from '$lib/types'
import { getAllTrips, getTripById } from '$lib/server/db/trips'

export async function load({ params }: { params: { id: string } }) {
	const allTrips = await getAllTrips()

	const items: SidebarItem[] = allTrips.reverse().map((trip) => {
		const startDate = new Date(trip.startDate)
		const endDate = new Date(trip.endDate)
		const formattedStart = startDate.toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit' })
		const formattedEnd = endDate.toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit' })

		return {
			id: trip.threadId,
			title: `${trip.destination} (${formattedStart} - ${formattedEnd})`,
			url: `/single-stop/${trip.threadId}`,
		}
	})

	const trip = await getTripById(params.id)

	return {
		threadId: params.id,
		items,
		trip,
	}
}
