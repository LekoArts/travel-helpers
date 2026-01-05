<script lang='ts'>
	/* eslint-disable svelte/no-at-html-tags */

	import { goto, invalidateAll } from '$app/navigation'
	import { resolve } from '$app/paths'
	import AppSidebar from '$lib/components/app-sidebar.svelte'
	import Collapsible from '$lib/components/collapsible.svelte'
	import QuickFacts from '$lib/components/quick-facts.svelte'
	import ResultItem from '$lib/components/result-item.svelte'
	import Snippet from '$lib/components/snippet.svelte'
	import { Button } from '$lib/components/ui/button'
	import * as Field from '$lib/components/ui/field'
	import { Input } from '$lib/components/ui/input'
	import * as Popover from '$lib/components/ui/popover'
	import { RangeCalendar } from '$lib/components/ui/range-calendar'
	import * as Sidebar from '$lib/components/ui/sidebar'
	import { Spinner } from '$lib/components/ui/spinner'
	import { Textarea } from '$lib/components/ui/textarea'
	import WeatherInsights from '$lib/components/weather-insights.svelte'
	import { formatDateShort } from '$lib/utils'
	import { getLocalTimeZone, parseDate, today } from '@internationalized/date'
	import ChevronDownIcon from '@lucide/svelte/icons/chevron-down'
	import { untrack } from 'svelte'
	import { createSingleStop as createSingleStopBase } from './data.remote'

	const { data } = $props()

	const createSingleStop = $derived.by(() => createSingleStopBase.for(data.threadId))

	async function handleDeleteTrip(threadId: string) {
		try {
			const response = await fetch(`/single-stop/${threadId}/delete`, {
				method: 'POST',
			})

			if (!response.ok) {
				throw new Error('Failed to delete trip')
			}

			// Invalidate all data to force reload of sidebar items
			await invalidateAll()
			
			// Redirect to new trip page after successful deletion
			await goto(resolve('/single-stop/new'))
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

	// Track form values in local state
	let startLocation = $state('')
	let destinationLocation = $state('')
	let buttonText = $state('Create Trip')

	// Update local state when trip data changes
	$effect(() => {
		if (data.trip) {
			startLocation = data.trip.start
			destinationLocation = data.trip.destination
			calendarValue = {
				start: parseDate(data.trip.startDate),
				end: parseDate(data.trip.endDate),
			}
			buttonText = 'Update Trip'
		}
		else {
			// Reset to defaults for new trip
			startLocation = ''
			destinationLocation = ''
			const defaultStart = today(getLocalTimeZone())
			const defaultEnd = defaultStart.add({ days: 7 })
			calendarValue = {
				start: defaultStart,
				end: defaultEnd,
			}
			buttonText = 'Create Trip'
		}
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
				createSingleStop.fields.startDate.set(startStr)
				createSingleStop.fields.endDate.set(endStr)
			})
		}
	})
</script>

<AppSidebar items={data.items} onDelete={handleDeleteTrip} />
<Sidebar.Inset>
	<h1 class='sr-only'>Single Stop</h1>
	<div>
		{#key data.threadId}
			{@const fields = createSingleStop.fields}
			{@const pending = createSingleStop.pending}
			{@const result = createSingleStop.result?.data || data.trip?.result}
			<form {...createSingleStop} oninput={() => createSingleStop.validate()} class='border bg-muted p-4 rounded-lg shadow'>
				<h2 class='text-2xl! font-bold!'>Travel Details</h2>
				<p class='text-muted-foreground'>Select your travel dates and location</p>
				<input type='hidden' name='threadId' value={data.threadId} />
				<Field.Group class='grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4 mt-4'>
					<Field.Field orientation='vertical'>
						<Field.Label for='start'>Start</Field.Label>
						<Input
							name='start'
							id='start'
							placeholder='Frankfurt am Main'
							bind:value={startLocation}
						/>
						{#each fields.start.issues() as issue}
							<Field.Error>{issue.message}</Field.Error>
						{/each}
					</Field.Field>
					<Field.Field orientation='vertical'>
						<Field.Label for='destination'>Destination</Field.Label>
						<Input
							name='destination'
							id='destination'
							placeholder='Seoul'
							bind:value={destinationLocation}
						/>
						{#each fields.destination.issues() as issue}
							<Field.Error>{issue.message}</Field.Error>
						{/each}
					</Field.Field>
					<Field.Field>
						<Field.Label for='dateRange'>Travel dates</Field.Label>
						<input type='hidden' {...fields.startDate.as('text')} />
						<input type='hidden' {...fields.endDate.as('text')} />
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
						{#each fields.startDate.issues() as issue}
							<Field.Error>{issue.message}</Field.Error>
						{/each}
						{#each fields.endDate.issues() as issue}
							<Field.Error>{issue.message}</Field.Error>
						{/each}
					</Field.Field>
					<Field.Field>
						<Field.Label for='context'>Additional questions</Field.Label>
						<Textarea placeholder="Anything else you'd like to know?" id='context' {...fields.context.as('text')} class='resize-none h-20' />
						{#each fields.context.issues() as issue}
							<Field.Error>{issue.message}</Field.Error>
						{/each}
					</Field.Field>
				</Field.Group>
				<Button type='submit' disabled={!!pending} class='mt-4'>
					{#if pending}
						<Spinner /> Loading...
					{:else}
						{buttonText}
					{/if}
				</Button>
			</form>
			<div class='h-18 w-full'></div>
			<div class='flex flex-col gap-6'>
				<ResultItem type='text' success={!!(result?.basics && result?.holidays)} pending={!!pending} title='Basics'>
					<div class='flex flex-col gap-2'>
						<Snippet title='Holidays'>
							{#if result?.holidays}
								<div class='flex flex-row items-center gap-2'>
									<div class='font-semibold text-sm'>Start:</div>
									<div class='text-sm'>{result.holidays.start.map(i => formatDateShort(i.date)).join(', ')}</div>
								</div>
								<div class='flex flex-row items-center gap-2'>
									<div class='font-semibold text-sm'>Destination:</div>
									<div class='text-sm'>{result.holidays.destination.map(i => formatDateShort(i.date)).join(', ')}</div>
								</div>
							{:else}
								<div class='text-sm'>No holidays found for the selected dates.</div>
							{/if}
						</Snippet>
						<Snippet title='Currency'>
							{#if result?.basics}
								<div class='flex flex-row items-center gap-2'>
									<div class='text-sm'>{result.basics.currency.name} ({result.basics.currency.symbol})</div>
								</div>
								<div class='flex flex-row items-center gap-2'>
									<div class='font-semibold text-sm'>Exchange Rate:</div>
									<div class='text-sm'>{result.basics.exchangeRate}</div>
								</div>
							{:else}
								<div class='text-sm'>Currency information not available.</div>
							{/if}
						</Snippet>
						<Snippet title='Time Zone'>
							{#if result?.basics}
								<div class='flex flex-row items-center gap-2'>
									<div class='text-sm'>{result.basics.timezone}</div>
								</div>
								<div class='flex flex-row items-center gap-2'>
									<div class='font-semibold text-sm'>Time Difference:</div>
									<div class='text-sm'>{result.basics.timeDifference}</div>
								</div>
							{:else}
								<div class='text-sm'>Time zone information not available.</div>
							{/if}
						</Snippet>
						<Collapsible summary='Learn more about your destination'>
							<div class='prose dark:prose-invert'>
								{@html result?.basics?.rest ?? 'No additional information available.'}
							</div>
						</Collapsible>
					</div>
				</ResultItem>
				<ResultItem type='card' success={!!result?.weather} pending={!!pending} title='Weather Insights'>
					<WeatherInsights data={result?.weather} />
				</ResultItem>
				<ResultItem type='bento' success={!!(result?.flight && result?.quickFacts)} pending={!!pending} title='Quick Facts'>
					{#if result?.flight && result?.quickFacts}
						<QuickFacts flight={result.flight} quickFacts={result.quickFacts} />
					{:else}
						<div class='text-sm'>Quick facts information not available.</div>
					{/if}
				</ResultItem>
				<ResultItem type='text' success={!!result?.research} pending={!!pending} title='Research'>
					{#if result?.research}
						<div class='prose dark:prose-invert'>
							{@html result.research}
						</div>
					{:else}
						<div class='text-sm'>Research information not available.</div>
					{/if}
				</ResultItem>
			</div>
		{/key}
	</div>
</Sidebar.Inset>
