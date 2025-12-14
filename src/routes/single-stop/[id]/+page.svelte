<script lang='ts'>
	import { goto, invalidateAll } from '$app/navigation'
	import AppSidebar from '$lib/components/app-sidebar.svelte'
	import { Button } from '$lib/components/ui/button'
	import * as Field from '$lib/components/ui/field'
	import { Input } from '$lib/components/ui/input'
	import * as Popover from '$lib/components/ui/popover'
	import { RangeCalendar } from '$lib/components/ui/range-calendar'
	import * as Sidebar from '$lib/components/ui/sidebar'
	import { Spinner } from '$lib/components/ui/spinner'
	import { Textarea } from '$lib/components/ui/textarea'
	import WeatherInsights from '$lib/components/weather-insights.svelte'
	import { deleteMemoryThread } from '$lib/mastra/apis'
	import { getLocalTimeZone, parseDate, today } from '@internationalized/date'
	import ChevronDownIcon from '@lucide/svelte/icons/chevron-down'
	import { untrack } from 'svelte'
	import { createSingleTrip as createSingleTripBase } from './data.remote'

	const { data } = $props()

	// Create an isolated form instance for this thread
	const createSingleTrip = $derived(createSingleTripBase.for(data.threadId))

	async function handleDeleteTrip(threadId: string) {
		if (!confirm('Are you sure you want to delete this trip?')) {
			return
		}

		try {
			await deleteMemoryThread(threadId, 'holidays-agent')

			// Invalidate all data to refresh the sidebar
			await invalidateAll()

			// If we deleted the currently viewed trip, redirect to new
			if (data.threadId === threadId) {
				await goto('/single-stop/new')
			}
		}
		catch (error) {
			console.error('Failed to delete trip:', error)
			alert('Failed to delete trip. Please try again.')
		}
	}

	const start = today(getLocalTimeZone())
	const end = start.add({ days: 7 })

	let calendarValue = $state({
		start,
		end,
	})

	// Prefill form with thread metadata when navigating to existing thread
	// This effect only runs when threadId or metadata changes
	$effect(() => {
		// Track only threadId and metadata changes
		const threadId = data.threadId
		const metadata = data.threadData?.metadata as {
			current?: string
			target?: string
			startDate?: string
			endDate?: string
			context?: string
		} | undefined

		// Use untrack to set form and calendar without triggering other effects
		untrack(() => {
			if (metadata) {
				// Set form fields from metadata
				createSingleTrip.fields.set({
					threadId,
					current: metadata.current || '',
					target: metadata.target || '',
					startDate: metadata.startDate || start.toString(),
					endDate: metadata.endDate || end.toString(),
					context: metadata.context || '',
				})

				// Set calendar value from metadata dates
				if (metadata.startDate && metadata.endDate) {
					try {
						calendarValue = {
							start: parseDate(metadata.startDate),
							end: parseDate(metadata.endDate),
						}
					}
					catch (e) {
						console.error('Failed to parse dates from metadata:', e)
					}
				}
			}
			else {
				// Reset to defaults for new thread
				createSingleTrip.fields.set({
					threadId,
					current: '',
					target: '',
					startDate: start.toString(),
					endDate: end.toString(),
					context: '',
				})

				calendarValue = {
					start,
					end,
				}
			}
		})
	})

	// Sync calendar value to form fields whenever calendar changes (user interaction)
	$effect(() => {
		// Only react to calendarValue changes
		const currentCalendar = calendarValue

		if (currentCalendar?.start && currentCalendar?.end) {
			const startStr = currentCalendar.start.toString()
			const endStr = currentCalendar.end.toString()

			// Use untrack to avoid triggering the form → calendar sync effect
			untrack(() => {
				createSingleTrip.fields.startDate.set(startStr)
				createSingleTrip.fields.endDate.set(endStr)
			})
		}
	})
</script>

<AppSidebar items={data.items} onDelete={handleDeleteTrip} />
<Sidebar.Inset>
	<h1 class='sr-only'>Title</h1>
	<Field.Set>
		<Field.Legend class='text-2xl! font-bold!'>Travel Details</Field.Legend>
		<Field.Description>Select your travel dates and location</Field.Description>

		{#key data.threadId}
			<form {...createSingleTrip} oninput={() => createSingleTrip.validate()}>
				<input type='hidden' name='threadId' value={data.threadId} />
				<Field.Group class='grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4'>
					<Field.Field orientation='vertical'>
						<Field.Label for='current'>Current location</Field.Label>
						<Input
							{...createSingleTrip.fields.current.as('text')}
							id='current'
							placeholder='Frankfurt am Main'
						/>
						{#each createSingleTrip.fields.current.issues() as issue}
							<Field.Error>{issue.message}</Field.Error>
						{/each}
					</Field.Field>
					<Field.Field orientation='vertical'>
						<Field.Label for='destination'>Destination</Field.Label>
						<Input
							{...createSingleTrip.fields.target.as('text')}
							id='target'
							placeholder='Seoul'
						/>
						{#each createSingleTrip.fields.target.issues() as issue}
							<Field.Error>{issue.message}</Field.Error>
						{/each}
					</Field.Field>
					<Field.Field>
						<Field.Label for='dateRange'>Travel dates</Field.Label>
						<input type='hidden' {...createSingleTrip.fields.startDate.as('text')} />
						<input type='hidden' {...createSingleTrip.fields.endDate.as('text')} />
						<Popover.Root>
							<Popover.Trigger>
								{#snippet child({ props })}
									<Button {...props} variant='outline' class='w-56 justify-between font-normal'>
										{calendarValue?.start && calendarValue?.end
											? `${calendarValue.start.toDate(getLocalTimeZone()).toLocaleDateString('en-GB')} - ${calendarValue.end.toDate(getLocalTimeZone()).toLocaleDateString('en-GB')}`
											: 'Select date'}
										<ChevronDownIcon />
									</Button>
								{/snippet}
							</Popover.Trigger>
							<Popover.Content align='start' class='w-auto overflow-hidden p-0'>
								<RangeCalendar
									locale='en-GB'
									bind:value={calendarValue}
									captionLayout='dropdown'
									minValue={today(getLocalTimeZone())}
									id='dateRange'
								/>
							</Popover.Content>
						</Popover.Root>
						{#each createSingleTrip.fields.startDate.issues() as issue}
							<Field.Error>{issue.message}</Field.Error>
						{/each}
						{#each createSingleTrip.fields.endDate.issues() as issue}
							<Field.Error>{issue.message}</Field.Error>
						{/each}
					</Field.Field>
					<Field.Field>
						<Field.Label for='context'>Additional context</Field.Label>
						<Textarea placeholder="Anything else you'd like to add?" id='context' {...createSingleTrip.fields.context.as('text')} class='resize-none h-20' />
						{#each createSingleTrip.fields.context.issues() as issue}
							<Field.Error>{issue.message}</Field.Error>
						{/each}
					</Field.Field>
				</Field.Group>
				<Field.Separator class='my-6' />
				<Button type='submit' disabled={!!createSingleTrip.pending}>
					{#if createSingleTrip.pending}
						<Spinner /> Creating Trip...
					{:else}
						Create Trip
					{/if}
				</Button>

				{#if createSingleTrip.result?.success}
					<div class='rounded-lg border border-green-500 bg-green-50 p-4'>
						<h3 class='font-semibold text-green-900'>Trip Created Successfully!</h3>
						<p class='text-sm text-green-700 mt-1'>{createSingleTrip.result.text}</p>
					</div>
				{/if}
			</form>
		{/key}

		{#if data.weatherInsights}
			<div class='mt-8'>
				<h2 class='text-xl font-semibold mb-4'>Weather Insights</h2>
				<WeatherInsights insights={data.weatherInsights} />
			</div>
		{/if}

		{#if data.threadData?.messages && data.threadData.messages.length > 0}
			<div class='mt-8'>
				<h2 class='text-xl font-semibold mb-4'>Conversation History</h2>
				{#each data.threadData.messages as message}
					<div class='mb-4 rounded-lg border p-4' class:bg-blue-500={message.role === 'user'} class:bg-green-500={message.role === 'assistant'}>
						<div class='font-semibold text-sm mb-1 capitalize'>{message.role}</div>
						<div class='text-sm whitespace-pre-wrap'>{message.content.content}</div>
					</div>
				{/each}
			</div>
		{/if}
	</Field.Set>
</Sidebar.Inset>
