<script lang='ts'>
	/* eslint-disable svelte/no-at-html-tags */
	import AppSidebar from '$lib/components/app-sidebar.svelte'
	import Collapsible from '$lib/components/collapsible.svelte'
	import ResultItem from '$lib/components/result-item.svelte'
	import Badge from '$lib/components/ui/badge/badge.svelte'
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
	import { getLocalTimeZone, today } from '@internationalized/date'
	import ChevronDownIcon from '@lucide/svelte/icons/chevron-down'
	import { untrack } from 'svelte'
	import { createSingleStop as createSingleStopBase } from './data.remote'

	const { data } = $props()

	const createSingleStop = $derived(createSingleStopBase.for(data.threadId))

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
			{@const result = createSingleStop.result}
			{@const pending = createSingleStop.pending}
			<form {...createSingleStop} oninput={() => createSingleStop.validate()} class='border bg-muted p-4 rounded-lg shadow'>
				<h2 class='text-2xl! font-bold!'>Travel Details</h2>
				<p class='text-muted-foreground'>Select your travel dates and location</p>
				<input type='hidden' name='threadId' value={data.threadId} />
				<Field.Group class='grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4 mt-4'>
					<Field.Field orientation='vertical'>
						<Field.Label for='start'>Start</Field.Label>
						<Input
							{...fields.start.as('text')}
							id='start'
							placeholder='Frankfurt am Main'
						/>
						{#each fields.start.issues() as issue}
							<Field.Error>{issue.message}</Field.Error>
						{/each}
					</Field.Field>
					<Field.Field orientation='vertical'>
						<Field.Label for='destination'>Destination</Field.Label>
						<Input
							{...fields.destination.as('text')}
							id='destination'
							placeholder='Seoul'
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
						<Spinner /> Creating Trip...
					{:else}
						Create Trip
					{/if}
				</Button>
			</form>
			<div class='h-18 w-full'></div>
			<div class='flex flex-col gap-6'>
				<ResultItem type='text' success={!!result?.success} pending={!!pending} title='Basics'>
					<div class='flex flex-col gap-4'>
						<div class='flex flex-row flex-wrap gap-x-4 gap-y-2 border rounded-lg p-1'>
							<Badge class='rounded-md'>Holidays</Badge>
							<div class='flex flex-row items-center gap-2'>
								<div class='font-semibold text-sm'>Start:</div>
								<div class='text-sm'>{result!.data.holidays.start.map(i => formatDateShort(i.date)).join(', ')}</div>
							</div>
							<div class='flex flex-row items-center gap-2'>
								<div class='font-semibold text-sm'>Destination:</div>
								<div class='text-sm'>{result!.data.holidays.destination.map(i => formatDateShort(i.date)).join(', ')}</div>
							</div>
						</div>
						<Collapsible summary='Learn more about your destination'>
							<div class='prose dark:prose-invert'>
								{@html result!.data.basics}
							</div>
						</Collapsible>
					</div>
				</ResultItem>
				<ResultItem type='card' success={!!result?.success} pending={!!pending} title='Weather Insights'>
					<WeatherInsights data={result!.data.weather} />
				</ResultItem>
			</div>
		{/key}
	</div>
</Sidebar.Inset>
