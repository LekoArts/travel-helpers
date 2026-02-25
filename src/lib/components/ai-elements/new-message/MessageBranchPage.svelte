<script lang='ts'>
	import type { Snippet } from 'svelte'
	import type { HTMLAttributes } from 'svelte/elements'
	import * as ButtonGroup from '$lib/components/ui/button-group/index.js'
	import { cn } from '$lib/utils'
	import { getMessageBranchContext } from './message-context.svelte.js'

	interface Props extends HTMLAttributes<HTMLSpanElement> {
		class?: string
		children?: Snippet
	}

	const { class: className, children, ...restProps }: Props = $props()

	const branchContext = getMessageBranchContext()
</script>

<ButtonGroup.Text
	class={cn('text-muted-foreground border-none bg-transparent shadow-none', className)}
	{...restProps}
>
	{#if children}
		{@render children()}
	{:else}
		{branchContext.currentBranch + 1} of {branchContext.totalBranches}
	{/if}
</ButtonGroup.Text>
