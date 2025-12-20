<script lang='ts'>
	import { buttonVariants } from '$lib/components/ui/button'
	import * as Card from '$lib/components/ui/card'
	import * as Collapsible from '$lib/components/ui/collapsible'
	import MinusIcon from '@lucide/svelte/icons/minus'
	import PlusIcon from '@lucide/svelte/icons/plus'

	interface Props {
		summary: string
		children: any
	}

	const props: Props = $props()

	let isOpen = $state(false)
</script>

<Collapsible.Root bind:open={isOpen}>
	<Collapsible.Trigger class={buttonVariants({ variant: 'outline', size: 'lg' })}>
		{#if isOpen}
			<MinusIcon class='size-4' />
		{:else}
			<PlusIcon class='size-4' />
		{/if}
		{props.summary}
	</Collapsible.Trigger>
	<Collapsible.Content class={[isOpen && 'mt-4']}>
		<Card.Root>
			<Card.Content>
				{@render props.children?.()}
			</Card.Content>
		</Card.Root>
	</Collapsible.Content>
</Collapsible.Root>
