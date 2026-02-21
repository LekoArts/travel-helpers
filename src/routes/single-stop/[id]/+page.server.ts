import type { TripResultData } from '$lib/server/db/trips'
import type { SidebarItem } from '$lib/types'
import { SingleStopSchema } from '$lib/schema'
import { getAllTrips, getTripById, upsertTrip } from '$lib/server/db/trips'
import { mastra } from '$mastra'
import { fail } from '@sveltejs/kit'

function deferred<T>() {
	let resolve: (value: T) => void
	let reject: (reason?: unknown) => void
	const promise = new Promise<T>((res, rej) => {
		resolve = res
		reject = rej
	})
	return { promise, resolve: resolve!, reject: reject! }
}

interface ActiveStream {

	streamOutput: any
	formData: {
		threadId: string
		start: string
		destination: string
		startDate: string
		endDate: string
		context?: string
	}
}

/** Active workflow streams keyed by threadId */
const activeStreams = new Map<string, ActiveStream>()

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

	const active = activeStreams.get(params.id)
    if (active) {
        activeStreams.delete(params.id)

        const holidays = deferred<TripResultData['holidays']>()
        const basics = deferred<TripResultData['basics']>()
        const weather = deferred<TripResultData['weather']>()
        const flight = deferred<TripResultData['flight']>()
        const quickFacts = deferred<TripResultData['quickFacts']>()
        const research = deferred<TripResultData['research']>()
        const saved = deferred<boolean>()

        const stepMap: Record<string, { resolve: (v: any) => void, reject: (e?: unknown) => void, key: string }> = {
            holidays: { resolve: holidays.resolve, reject: holidays.reject, key: 'holidays' },
            basics: { resolve: basics.resolve, reject: basics.reject, key: 'basics' },
            weather: { resolve: weather.resolve, reject: weather.reject, key: 'weather' },
            flight: { resolve: flight.resolve, reject: flight.reject, key: 'flight' },
            quickFacts: { resolve: quickFacts.resolve, reject: quickFacts.reject, key: 'quickFacts' },
            research: { resolve: research.resolve, reject: research.reject, key: 'research' },
        }

        const resolved = new Set<string>()

        // Consume the stream in the background
        const consume = async () => {
            try {
                for await (const event of active.streamOutput.fullStream) {
                    if (event.type === 'workflow-step-result' && event.payload.status === 'success') {
                        const stepId = event.payload.id
                        const step = stepMap[stepId]
                        if (step && !resolved.has(stepId) && event.payload.output) {
                            resolved.add(stepId)
                            step.resolve(event.payload.output[step.key] ?? null)
                        }
                    }
                }
            }
            catch (err) {
                for (const [id, step] of Object.entries(stepMap)) {
                    if (!resolved.has(id)) {
                        step.reject(err)
                    }
                }
                saved.resolve(false)
                return
            }

            // Resolve any remaining unresolved promises with null
            for (const [id, step] of Object.entries(stepMap)) {
                if (!resolved.has(id)) {
                    step.resolve(null)
                }
            }

            // Save to DB with the final result
            try {
                const result = await active.streamOutput.result
                if (result.status === 'success') {
                    await upsertTrip(active.formData, result.result as TripResultData)
                }
                saved.resolve(true)
            }
            catch (dbError) {
                console.warn('Failed to save trip to database:', dbError)
                saved.resolve(false)
            }
        }

        consume()

        // Optimistically add the new trip to the sidebar
        const fd = active.formData
        const startDate = new Date(fd.startDate)
        const endDate = new Date(fd.endDate)
        const formattedStart = startDate.toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit' })
        const formattedEnd = endDate.toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit' })

        // Only add if not already in the list (e.g. updating an existing trip)
        if (!items.some(item => item.id === params.id)) {
            items.unshift({
                id: params.id,
                title: `${fd.destination} (${formattedStart} - ${formattedEnd})`,
                url: `/single-stop/${params.id}`,
            })
        }

        return {
            threadId: params.id,
            items,
            trip: {
                start: fd.start,
                destination: fd.destination,
                startDate: fd.startDate,
                endDate: fd.endDate,
                context: fd.context ?? null,
                result: null,
            },
            streaming: {
                holidays: holidays.promise,
                basics: basics.promise,
                weather: weather.promise,
                flight: flight.promise,
                quickFacts: quickFacts.promise,
                research: research.promise,
                saved: saved.promise,
            },
        }
    }

	const trip = await getTripById(params.id)

	return {
		threadId: params.id,
		items,
		trip,
		streaming: null,
	}
}

export const actions = {
	default: async ({ request }) => {
		const formData = await request.formData()
		const raw = Object.fromEntries(formData.entries())
		const parsed = SingleStopSchema.safeParse(raw)

		if (!parsed.success) {
			return fail(400, { errors: parsed.error.flatten().fieldErrors })
		}

		const data = parsed.data

		const start = new Date(data.startDate)
		const end = new Date(data.endDate)
		if (end < start) {
			return fail(400, { errors: { endDate: ['End date must be after start date'] } })
		}

		const workflow = mastra.getWorkflowById('single-stop-workflow')
		const run = await workflow.createRun()
		const streamOutput = await run.stream({ inputData: data })

		// Store the stream so the load function can consume it
		activeStreams.set(data.threadId, {
			streamOutput,
			formData: {
				threadId: data.threadId,
				start: data.start,
				destination: data.destination,
				startDate: data.startDate,
				endDate: data.endDate,
				context: data.context,
			},
		})

		return { success: true }
	},
}
