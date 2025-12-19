<script lang='ts'>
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
	import { getLocalTimeZone, today } from '@internationalized/date'
	import ChevronDownIcon from '@lucide/svelte/icons/chevron-down'
	import { untrack } from 'svelte'
	import { createSingleTrip as createSingleTripBase } from './data.remote'

	const { data } = $props()

	const createSingleTrip = $derived(createSingleTripBase.for(data.threadId))

	async function handleDeleteTrip(_threadId: string) {
		try {
		// TODO
		}
		catch (error) {
			console.error('Failed to delete trip:', error)
		}
	}

	const start = today(getLocalTimeZone())
	const end = start.add({ days: 7 })

	let calendarValue = $state({
		start,
		end,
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
	<h1 class='sr-only'>Single Trip</h1>
	<div>
		{#key data.threadId}
			<form {...createSingleTrip} oninput={() => createSingleTrip.validate()} class='border border-card-foreground/15 bg-muted p-4 rounded-lg shadow'>
				<h2 class='text-2xl! font-bold!'>Travel Details</h2>
				<p class='text-muted-foreground'>Select your travel dates and location</p>
				<input type='hidden' name='threadId' value={data.threadId} />
				<Field.Group class='grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4 mt-4'>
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
							{...createSingleTrip.fields.destination.as('text')}
							id='destination'
							placeholder='Seoul'
						/>
						{#each createSingleTrip.fields.destination.issues() as issue}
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
						<Field.Label for='context'>Additional questions</Field.Label>
						<Textarea placeholder="Anything else you'd like to know?" id='context' {...createSingleTrip.fields.context.as('text')} class='resize-none h-20' />
						{#each createSingleTrip.fields.context.issues() as issue}
							<Field.Error>{issue.message}</Field.Error>
						{/each}
					</Field.Field>
				</Field.Group>
				<Button type='submit' disabled={!!createSingleTrip.pending} class='mt-4'>
					{#if createSingleTrip.pending}
						<Spinner /> Creating Trip...
					{:else}
						Create Trip
					{/if}
				</Button>
			</form>
			{#if createSingleTrip.result?.success}
				<div class='rounded-lg border border-green-500 bg-green-50 p-4'>
					<h3 class='font-semibold text-green-900'>Trip Created Successfully!</h3>
					<p class='text-sm text-green-700 mt-1'>{createSingleTrip.result.data.text}</p>
				</div>
				<div class='mt-8'>
					<h2 class='text-xl font-semibold mb-4'>Weather Insights</h2>
					<WeatherInsights data={createSingleTrip.result.data.weather} />
				</div>
			{/if}
		{/key}
	</div>
</Sidebar.Inset>
