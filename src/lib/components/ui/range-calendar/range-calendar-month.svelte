<script lang='ts'>
	import type { WithElementRef } from '$lib/utils.js'
	import type { HTMLAttributes } from 'svelte/elements'
	import { cn } from '$lib/utils.js'

	let {
		ref = $bindable(null),
		class: className,
		children,
		...restProps
	}: WithElementRef<HTMLAttributes<HTMLElement>> = $props()
</script>

<div {...restProps} bind:this={ref} class={cn('flex flex-col', className)}>
	{@render children?.()}
</div>
