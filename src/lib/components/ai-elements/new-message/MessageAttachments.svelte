<script lang='ts'>
	import type { Snippet } from 'svelte'
	import type { HTMLAttributes } from 'svelte/elements'
	import { cn } from '$lib/utils'

	interface Props extends HTMLAttributes<HTMLDivElement> {
		class?: string
		children?: Snippet
	}

	const { class: className, children, ...restProps }: Props = $props()

	// Check if children is provided
	const hasChildren = $derived(!!children)
</script>

{#if hasChildren}
	<div class={cn('ml-auto flex w-fit flex-wrap items-start gap-2', className)} {...restProps}>
		{@render children?.()}
	</div>
{/if}
