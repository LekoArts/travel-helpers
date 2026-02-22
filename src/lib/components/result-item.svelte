<script lang='ts'>
	import { Skeleton } from '$lib/components/ui/skeleton'

	interface Props {
		type: 'text' | 'card' | 'bento'
		title: string
		pending: boolean
		success: boolean
		children: any
	}

	const props: Props = $props()
</script>

{#if props.pending}
	{#if props.type === 'text'}
		<div>
			<h2 class='text-2xl font-semibold mb-4'>{props.title}</h2>
			<div class='space-y-2'>
				<Skeleton class='h-4 w-full' />
				<Skeleton class='h-4 w-full' />
				<Skeleton class='h-4 w-full' />
			</div>
		</div>
	{:else if props.type === 'card'}
		<div>
			<h2 class='text-2xl font-semibold mb-4'>{props.title}</h2>
			<Skeleton class='h-32 w-full rounded-lg' />
		</div>
	{:else if props.type === 'bento'}
		<div>
			<h2 class='text-2xl font-semibold mb-4'>{props.title}</h2>
			<div class='grid grid-cols-3 grid-rows-3 gap-4'>
				<Skeleton class='row-span-3 row-start-1 rounded-lg' />
				<Skeleton class='h-15 col-start-2 row-start-1 rounded-lg' />
				<Skeleton class='row-span-3 col-start-3 row-start-1 rounded-lg' />
				<Skeleton class='row-span-2 col-start-2 row-start-2 rounded-lg' />
			</div>
		</div>
	{/if}
{:else if props.success}
	<div>
		<h2 class='text-2xl font-semibold mb-4'>{props.title}</h2>
		{@render props.children?.()}
	</div>
{/if}
