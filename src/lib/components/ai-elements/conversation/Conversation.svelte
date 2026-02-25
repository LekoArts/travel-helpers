<script lang='ts' module>
	import type { WithElementRef } from '$lib/utils'
	import type { Snippet } from 'svelte'
	import type { HTMLAttributes } from 'svelte/elements'
	import { cn } from '$lib/utils'

	export interface ConversationProps extends WithElementRef<HTMLAttributes<HTMLDivElement>> {
		children?: Snippet
		initial?: ScrollBehavior
		resize?: ScrollBehavior
	}
</script>

<script lang='ts'>
	import { setStickToBottomContext } from './stick-to-bottom-context.svelte.js'

	let {
		class: className,
		children,
		initial = 'smooth',
		resize = 'smooth',
		ref = $bindable(null),
		...restProps
	}: ConversationProps = $props()

	const context = setStickToBottomContext()
</script>

<div
	bind:this={ref}
	class={cn('relative flex h-full flex-col overflow-hidden', className)}
	role='log'
	{...restProps}
>
	{@render children?.()}
</div>
