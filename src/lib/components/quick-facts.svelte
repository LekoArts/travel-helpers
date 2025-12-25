<script lang='ts'>
	import type { FlightOutput, QuickFactsOutput } from '$lib/schema'

	interface Props {
		flight: FlightOutput
		quickFacts: QuickFactsOutput
	}

	const { flight, quickFacts }: Props = $props()

	$inspect(quickFacts)
</script>

<section class='grid gap-4 lg:grid-cols-3 lg:grid-rows-2'>
	<div class='relative lg:row-span-2'>
		<div class='absolute inset-px rounded-lg border bg-card lg:rounded-l-4xl'></div>
		<div class='relative flex h-full flex-col overflow-hidden rounded-[calc(var(--radius-lg)+1px)] lg:rounded-l-[calc(2rem+1px)]'>
			<div class='px-8 pt-8 pb-3 sm:px-10 sm:pt-10 sm:pb-0'>
				<h3 class='mt-2 text-2xl font-medium tracking-tight text-card-foreground max-lg:text-center'>Viewpoints & Photography</h3>
				<div class='mt-4 max-w-lg text-muted-foreground max-lg:text-center'>
					<ul class='flex flex-wrap gap-x-4 gap-y-1'>
						{#each quickFacts.viewpoints as viewpoint}
							<li>
								<a target='_blank' href={viewpoint.link}>{viewpoint.name}</a>
							</li>
						{/each}
					</ul>
				</div>
			</div>
			<div class='@container relative min-h-120 w-full grow max-lg:mx-auto max-lg:max-w-sm'>
				<div class='absolute inset-x-10 top-10 bottom-0 overflow-hidden rounded-t-[12cqw] border-x-[3cqw] border-t-[3cqw] border-gray-700 bg-gray-900 outline outline-white/20'>
					<img src={quickFacts.viewpoints[0].imageUrl} alt="" class='size-full object-cover object-top' />
				</div>
			</div>
		</div>
		<div class='pointer-events-none absolute inset-px rounded-lg shadow-sm outline outline-white/15 lg:rounded-l-4xl'></div>
	</div>
	<div class='relative max-lg:row-start-1'>
		<div class='absolute inset-px rounded-lg bg-card border max-lg:rounded-t-4xl'></div>
		<div class='relative flex h-full flex-col overflow-hidden rounded-[calc(var(--radius-lg)+1px)] max-lg:rounded-t-[calc(2rem+1px)]'>
			<div class='px-8 pt-8 sm:px-10 sm:pt-10'>
				<h3 class='mt-2 text-2xl font-medium tracking-tight text-card-foreground max-lg:text-center'>Local Dishes</h3>
				<div class='mt-4 max-w-lg text-muted-foreground max-lg:text-center'>
					<ul class='flex flex-wrap gap-x-4 gap-y-1'>
						{#each quickFacts.localDishes as dish}
							<li>
								<a target='_blank' href={dish.link}>{dish.name}</a>
							</li>
						{/each}
					</ul>
				</div>
			</div>
		</div>
		<div class='pointer-events-none absolute inset-px rounded-lg shadow-sm outline outline-white/15 max-lg:rounded-t-4xl'></div>
	</div>
	<div class='relative max-lg:row-start-3 lg:col-start-2 lg:row-start-2'>
		<div class='absolute inset-px rounded-lg bg-card border'></div>
		<div class='relative flex h-full flex-col overflow-hidden rounded-[calc(var(--radius-lg)+1px)]'>
			<div class='px-8 pt-8 sm:px-10 sm:pt-10'>
				<h3 class='mt-2 text-2xl font-medium tracking-tight text-card-foreground max-lg:text-center'>Flights</h3>
				<div class='mt-2 max-w-lg text-muted-foreground max-lg:text-center'>{flight.departureIATA} to {flight.arrivalIATA}<br />{flight.duration}<br />{flight.priceEUR}</div>
			</div>
		</div>
		<div class='pointer-events-none absolute inset-px rounded-lg shadow-sm outline outline-white/15'></div>
	</div>
	<div class='relative lg:row-span-2'>
		<div class='absolute inset-px rounded-lg bg-card border max-lg:rounded-b-4xl lg:rounded-r-4xl'></div>
		<div class='relative flex h-full flex-col overflow-hidden rounded-[calc(var(--radius-lg)+1px)] max-lg:rounded-b-[calc(2rem+1px)] lg:rounded-r-[calc(2rem+1px)]'>
			<div class='px-8 pt-8 pb-3 sm:px-10 sm:pt-10 sm:pb-0'>
				<h3 class='mt-2 text-2xl font-medium tracking-tight text-card-foreground max-lg:text-center'>Sightseeing</h3>
				<div class='mt-2 max-w-lg text-muted-foreground max-lg:text-center'>
					<ul class='flex flex-wrap gap-x-4 gap-y-1'>
						{#each quickFacts.sightseeing as sight}
							<li>
								<a target='_blank' href={sight.link}>{sight.name}</a>
							</li>
						{/each}
					</ul>
				</div>
			</div>
			<div class='relative min-h-120 w-full grow'>
			</div>
		</div>
		<div class='pointer-events-none absolute inset-px rounded-lg shadow-sm outline outline-white/15 max-lg:rounded-b-4xl lg:rounded-r-4xl'></div>
	</div>
</section>
