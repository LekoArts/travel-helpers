<script lang='ts'>
	import type { FlightOutput, QuickFactsOutput } from '$lib/schema'
	import PlaneLanding from '@lucide/svelte/icons/plane-landing'
	import PlaneTakeoff from '@lucide/svelte/icons/plane-takeoff'

	interface Props {
		flight: FlightOutput
		quickFacts: QuickFactsOutput
	}

	const { flight, quickFacts }: Props = $props()
</script>

<section class='grid gap-4 lg:grid-cols-3 lg:grid-rows-2'>
	<div class='relative lg:row-span-2'>
		<div class='absolute inset-px rounded-lg border bg-card lg:rounded-l-4xl'></div>
		<div class='relative flex h-full flex-col overflow-hidden rounded-[calc(var(--radius-lg)+1px)] lg:rounded-l-[calc(2rem+1px)]'>
			<div class='px-8 pt-8 pb-3 sm:px-10 sm:pt-10 sm:pb-0'>
				<h3 class='mt-2 text-2xl font-medium tracking-tight text-card-foreground max-lg:text-center'>Viewpoints & Photography</h3>
				<div class='mt-4 max-w-lg text-muted-foreground max-lg:text-center'>
					<ul class='flex flex-wrap gap-x-4 gap-y-1'>
						{#each quickFacts.viewpoints.items as viewpoint}
							<li>
								<a target='_blank' href={viewpoint.link}>{viewpoint.name}</a>
							</li>
						{/each}
					</ul>
				</div>
			</div>
			<div class='@container relative min-h-60 w-full grow max-lg:mx-auto max-lg:max-w-sm'>
				<div class='absolute inset-x-10 top-10 bottom-0.5 overflow-hidden rounded-t-[12cqw]'>
					<img loading='lazy' src={quickFacts.viewpoints.imageUrl} alt="" class='size-full object-cover object-top' />
				</div>
			</div>
		</div>
		<div class='pointer-events-none absolute inset-px rounded-lg shadow-sm lg:rounded-l-4xl'></div>
	</div>
	<div class='relative max-lg:row-start-1'>
		<div class='absolute inset-px rounded-lg bg-card border max-lg:rounded-t-4xl'></div>
		<div class='relative flex h-full flex-col overflow-hidden rounded-[calc(var(--radius-lg)+1px)] max-lg:rounded-t-[calc(2rem+1px)]'>
			<div class='px-8 pt-8 sm:px-10 sm:pt-10'>
				<h3 class='mt-2 text-2xl font-medium tracking-tight text-card-foreground max-lg:text-center'>Local Dishes</h3>
				<div class='mt-4 max-w-lg text-muted-foreground max-lg:text-center'>
					<ul class='flex flex-wrap gap-x-4 gap-y-1'>
						{#each quickFacts.localDishes.items as dish}
							<li>
								<a target='_blank' href={dish.link}>{dish.name}</a>
							</li>
						{/each}
					</ul>
				</div>
			</div>
			<div class='@container relative min-h-50 w-full grow max-lg:mx-auto max-lg:max-w-sm'>
				<div class='absolute inset-x-10 top-10 bottom-0.5 overflow-hidden rounded-t-[6cqw]'>
					<img loading='lazy' src={quickFacts.localDishes.imageUrl} alt="" class='size-full object-cover object-top' />
				</div>
			</div>
		</div>
		<div class='pointer-events-none absolute inset-px rounded-lg shadow-sm max-lg:rounded-t-4xl'></div>
	</div>
	<div class='relative max-lg:row-start-3 lg:col-start-2 lg:row-start-2'>
		<div class='absolute inset-px rounded-lg bg-card border'></div>
		<div class='relative flex h-full flex-col overflow-hidden rounded-[calc(var(--radius-lg)+1px)]'>
			<div class='px-8 pt-8 sm:px-10 sm:pt-10'>
				<h3 class='mt-2 mb-4 text-2xl font-medium tracking-tight text-card-foreground max-lg:text-center'>Flights</h3>
				<div class='flex flex-row items-start gap-4 justify-between'>
					<div>
						<div class='text-xl font-bold flex flex-row items-center gap-2'>
							<PlaneTakeoff class='size-6 text-primary dark:text-chart-3' /> {flight.departureIATA}
						</div>
						<div class='text-muted-foreground'>
							{flight.departureTime}
						</div>
					</div>
					<div>
						{flight.duration} h
					</div>
					<div>
						<div class='text-xl font-bold flex flex-row items-center gap-2'>
							<PlaneLanding class='size-6 text-primary dark:text-chart-3' /> {flight.arrivalIATA}
						</div>
						<div class='text-muted-foreground text-right'>
							{flight.arrivalTime}
						</div>
					</div>
				</div>
				<div class='my-4 max-w-lg text-muted-foreground text-center'>{flight.airline} - €{flight.priceEUR}</div>
			</div>
		</div>
		<div class='pointer-events-none absolute inset-px rounded-lg shadow-sm'></div>
	</div>
	<div class='relative lg:row-span-2'>
		<div class='absolute inset-px rounded-lg bg-card border max-lg:rounded-b-4xl lg:rounded-r-4xl'></div>
		<div class='relative flex h-full flex-col overflow-hidden rounded-[calc(var(--radius-lg)+1px)] max-lg:rounded-b-[calc(2rem+1px)] lg:rounded-r-[calc(2rem+1px)]'>
			<div class='px-8 pt-8 pb-3 sm:px-10 sm:pt-10 sm:pb-0'>
				<h3 class='mt-2 text-2xl font-medium tracking-tight text-card-foreground max-lg:text-center'>Sightseeing</h3>
				<div class='mt-2 max-w-lg text-muted-foreground max-lg:text-center'>
					<ul class='flex flex-wrap gap-x-4 gap-y-1'>
						{#each quickFacts.sightseeing.items as sight}
							<li>
								<a target='_blank' href={sight.link}>{sight.name}</a>
							</li>
						{/each}
					</ul>
				</div>
			</div>
			<div class='relative min-h-60 w-full grow'>
				<div class='absolute top-10 right-0.5 bottom-0.5 left-10 overflow-hidden rounded-tl-xl'>
					<img loading='lazy' src={quickFacts.sightseeing.imageUrl} alt="" class='w-full size-full object-cover object-top' />
				</div>
			</div>
		</div>
		<div class='pointer-events-none absolute inset-px rounded-lg shadow-sm max-lg:rounded-b-4xl lg:rounded-r-4xl'></div>
	</div>
</section>
