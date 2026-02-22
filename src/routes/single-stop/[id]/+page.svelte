<script lang='ts'>
	/* eslint-disable svelte/no-at-html-tags */
    import { browser } from '$app/environment'
    import { enhance } from '$app/forms'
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

	const { data, form: formResult } = $props()
	let submitting = $state(false)
	let processing = $state(false)
	// Optimistic sidebar items — updated immediately on submit, then synced from server
	let optimisticItem = $state<{ id: string, title: string, url: string } | null>(null)
	const sidebarItems = $derived.by(() => {
		const items = [...data.items]
		if (optimisticItem && !items.some(i => i.id === optimisticItem!.id)) {
			items.unshift(optimisticItem)
		}
		return items
	})

	async function handleDeleteTrip(threadId: string) {
		try {
			const response = await fetch(`/single-stop/${threadId}/delete`, {
				method: 'POST',
			})

			if (!response.ok) {
				throw new Error('Failed to delete trip')
			}
            await invalidateAll()
            if (threadId === data.threadId) {
                await goto(resolve('/single-stop/new'))
            }
		}
		catch (error) {
			console.error('Failed to delete trip:', error)
		}
	}

	const defaultStart = today(getLocalTimeZone())
	const defaultEnd = defaultStart.add({ days: 7 })

	let calendarValue = $state({
		start: defaultStart,
		end: defaultEnd,
	})

	let startLocation = $state('')
	let destinationLocation = $state('')
	let context = $state('')
    // Update local state when trip data changes
    $effect(() => {
        if (data.trip) {
            startLocation = data.trip.start
            destinationLocation = data.trip.destination
            context = data.trip.context ?? ''
            calendarValue = {
                start: parseDate(data.trip.startDate),
                end: parseDate(data.trip.endDate),
            }
        }
        else {
            startLocation = ''
            destinationLocation = ''
            context = ''
            const s = today(getLocalTimeZone())
            const e = s.add({ days: 7 })
            calendarValue = { start: s, end: e }
        }
    })

    // Show "Update Trip" only when a trip result exists in DB (workflow fully complete)
    const isExistingTrip = $derived(!!data.trip?.result)

	const startDateStr = $derived(calendarValue?.start?.toString() ?? '')
	const endDateStr = $derived(calendarValue?.end?.toString() ?? '')
	// Streaming data (form was just submitted) — assigned to a local for narrowing
	const streaming = $derived(data.streaming)
	// Static result from DB (existing trip)
	const staticResult = $derived(data.trip?.result)
	// Whether to show results at all (includes processing for immediate skeleton display)
	const showResults = $derived(!!streaming || !!staticResult || processing)

	// When streaming arrives, processing is handled by the {#await} blocks
	$effect(() => {
		if (streaming)
			processing = false
	})
    // When the workflow finishes and is saved to DB, invalidate to reload fresh data (updates sidebar)
    $effect(() => {
        if (!streaming)
            return
        if (!browser)
            return
        streaming.saved.then(() => invalidateAll()).catch(() => {})
    })

	// Validation errors from form action — use Record type for safe access
	const errors = $derived(formResult?.errors as Record<string, string[]> | undefined)
</script>

<AppSidebar items={sidebarItems} onDelete={handleDeleteTrip} />
<Sidebar.Inset>
	<h1 class='sr-only'>Single Stop</h1>
	<div>
		{#key data.threadId}
			<form
				method='POST'
                use:enhance={() => {
                    submitting = true
                    processing = true

                    // Optimistically add this trip to the sidebar immediately
                    const startDate = new Date(startDateStr)
                    const endDate = new Date(endDateStr)
                    const fmtStart = startDate.toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit' })
                    const fmtEnd = endDate.toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit' })
                    optimisticItem = {
                        id: data.threadId,
                        title: `${destinationLocation} (${fmtStart} - ${fmtEnd})`,
                        url: `/single-stop/${data.threadId}`,
                    }

                    return async ({ update }) => {
                        await update({ reset: false })
                        submitting = false
                        optimisticItem = null // server data has arrived, no longer needed
                    }
                }}
				class='border bg-muted p-4 rounded-lg shadow'
			>
				<h2 class='text-2xl! font-bold!'>Travel Details</h2>
				<p class='text-muted-foreground'>Select your travel dates and location</p>
				<input type='hidden' name='threadId' value={data.threadId} />
				<input type='hidden' name='startDate' value={startDateStr} />
				<input type='hidden' name='endDate' value={endDateStr} />
				<Field.Group class='grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4 mt-4'>
					<Field.Field orientation='vertical'>
						<Field.Label for='start'>Start</Field.Label>
						<Input
							name='start'
							id='start'
							placeholder='Frankfurt am Main'
							bind:value={startLocation}
						/>
						{#if errors?.start}
							{#each errors.start as issue}
								<Field.Error>{issue}</Field.Error>
							{/each}
						{/if}
					</Field.Field>
					<Field.Field orientation='vertical'>
						<Field.Label for='destination'>Destination</Field.Label>
						<Input
							name='destination'
							id='destination'
							placeholder='Seoul'
							bind:value={destinationLocation}
						/>
						{#if errors?.destination}
							{#each errors.destination as issue}
								<Field.Error>{issue}</Field.Error>
							{/each}
						{/if}
					</Field.Field>
					<Field.Field>
						<Field.Label for='dateRange'>Travel dates</Field.Label>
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
						{#if errors?.startDate}
							{#each errors.startDate as issue}
								<Field.Error>{issue}</Field.Error>
							{/each}
						{/if}
						{#if errors?.endDate}
							{#each errors.endDate as issue}
								<Field.Error>{issue}</Field.Error>
							{/each}
						{/if}
					</Field.Field>
					<Field.Field>
						<Field.Label for='context'>Additional questions</Field.Label>
						<Textarea placeholder="Anything else you'd like to know?" id='context' name='context' bind:value={context} class='resize-none h-20' />
					</Field.Field>
				</Field.Group>
                <Button type='submit' disabled={submitting || processing || !!streaming} class='mt-4'>
                    {#if submitting || processing || !!streaming}
                        <Spinner /> Loading...
                    {:else if isExistingTrip}
                        Update Trip
                    {:else}
                        Create Trip
                    {/if}
                </Button>
			</form>
			{#if showResults}
				<div class='h-18 w-full'></div>
				<div class='flex flex-col gap-6'>
					{#if processing}
						<ResultItem type='text' pending={true} success={false} title='Basics'>
							<div></div>
						</ResultItem>
						<ResultItem type='card' pending={true} success={false} title='Weather Insights'>
							<div></div>
						</ResultItem>
						<ResultItem type='bento' pending={true} success={false} title='Quick Facts'>
							<div></div>
						</ResultItem>
						<ResultItem type='text' pending={true} success={false} title='Research'>
							<div></div>
						</ResultItem>
					{:else if streaming}
						{#await Promise.all([streaming.basics, streaming.holidays])}
							<ResultItem type='text' pending={true} success={false} title='Basics'>
								<div></div>
							</ResultItem>
						{:then [basics, holidays]}
							<ResultItem type='text' pending={false} success={!!(basics && holidays)} title='Basics'>
								<div class='flex flex-col gap-2'>
									<Snippet title='Holidays'>
										{#if holidays}
											<div class='flex flex-row items-center gap-2'>
												<div class='font-semibold text-sm'>Start:</div>
												<div class='text-sm'>{holidays.start.map((i: { date: string }) => formatDateShort(i.date)).join(', ')}</div>
											</div>
											<div class='flex flex-row items-center gap-2'>
												<div class='font-semibold text-sm'>Destination:</div>
												<div class='text-sm'>{holidays.destination.map((i: { date: string }) => formatDateShort(i.date)).join(', ')}</div>
											</div>
										{:else}
											<div class='text-sm'>No holidays found for the selected dates.</div>
										{/if}
									</Snippet>
									<Snippet title='Currency'>
										{#if basics}
											<div class='flex flex-row items-center gap-2'>
												<div class='text-sm'>{basics.currency.name} ({basics.currency.symbol})</div>
											</div>
											<div class='flex flex-row items-center gap-2'>
												<div class='font-semibold text-sm'>Exchange Rate:</div>
												<div class='text-sm'>{basics.exchangeRate}</div>
											</div>
										{:else}
											<div class='text-sm'>Currency information not available.</div>
										{/if}
									</Snippet>
									<Snippet title='Time Zone'>
										{#if basics}
											<div class='flex flex-row items-center gap-2'>
												<div class='text-sm'>{basics.timezone}</div>
											</div>
											<div class='flex flex-row items-center gap-2'>
												<div class='font-semibold text-sm'>Time Difference:</div>
												<div class='text-sm'>{basics.timeDifference}</div>
											</div>
										{:else}
											<div class='text-sm'>Time zone information not available.</div>
										{/if}
									</Snippet>
									<Collapsible summary='Learn more about your destination'>
										<div class='prose dark:prose-invert'>
											{@html basics?.rest ?? 'No additional information available.'}
										</div>
									</Collapsible>
								</div>
							</ResultItem>
						{/await}

						{#await streaming.weather}
							<ResultItem type='card' pending={true} success={false} title='Weather Insights'>
								<div></div>
							</ResultItem>
						{:then weather}
							<ResultItem type='card' pending={false} success={!!weather} title='Weather Insights'>
								<WeatherInsights data={weather} />
							</ResultItem>
						{/await}

						{#await Promise.all([streaming.flight, streaming.quickFacts])}
							<ResultItem type='bento' pending={true} success={false} title='Quick Facts'>
								<div></div>
							</ResultItem>
						{:then [flight, quickFacts]}
							<ResultItem type='bento' pending={false} success={!!(flight && quickFacts)} title='Quick Facts'>
								{#if flight && quickFacts}
									<QuickFacts {flight} {quickFacts} />
								{:else}
									<div class='text-sm'>Quick facts information not available.</div>
								{/if}
							</ResultItem>
						{/await}

						{#await streaming.research}
							<ResultItem type='text' pending={true} success={false} title='Research'>
								<div></div>
							</ResultItem>
						{:then research}
							<ResultItem type='text' pending={false} success={!!research} title='Research'>
								{#if research}
									<div class='prose dark:prose-invert'>
										{@html research}
									</div>
								{:else}
									<div class='text-sm'>Research information not available.</div>
								{/if}
							</ResultItem>
						{/await}
					{:else}
						{@const result = staticResult}
						<ResultItem type='text' pending={false} success={!!(result?.basics && result?.holidays)} title='Basics'>
							<div class='flex flex-col gap-2'>
								<Snippet title='Holidays'>
									{#if result?.holidays}
										<div class='flex flex-row items-center gap-2'>
											<div class='font-semibold text-sm'>Start:</div>
											<div class='text-sm'>{result.holidays.start.map((i: { date: string }) => formatDateShort(i.date)).join(', ')}</div>
										</div>
										<div class='flex flex-row items-center gap-2'>
											<div class='font-semibold text-sm'>Destination:</div>
											<div class='text-sm'>{result.holidays.destination.map((i: { date: string }) => formatDateShort(i.date)).join(', ')}</div>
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
						<ResultItem type='card' pending={false} success={!!result?.weather} title='Weather Insights'>
							<WeatherInsights data={result?.weather} />
						</ResultItem>
						<ResultItem type='bento' pending={false} success={!!(result?.flight && result?.quickFacts)} title='Quick Facts'>
							{#if result?.flight && result?.quickFacts}
								<QuickFacts flight={result.flight} quickFacts={result.quickFacts} />
							{:else}
								<div class='text-sm'>Quick facts information not available.</div>
							{/if}
						</ResultItem>
						<ResultItem type='text' pending={false} success={!!result?.research} title='Research'>
							{#if result?.research}
								<div class='prose dark:prose-invert'>
									{@html result.research}
								</div>
							{:else}
								<div class='text-sm'>Research information not available.</div>
							{/if}
						</ResultItem>
					{/if}
				</div>
			{/if}
		{/key}
	</div>
</Sidebar.Inset>
