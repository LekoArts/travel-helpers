<script lang='ts'>
	import type { Snippet } from 'svelte'
	import type { HTMLAttributes } from 'svelte/elements'
	import { cn } from '$lib/utils'

	interface Props extends HTMLAttributes<HTMLDivElement> {
		class?: string
		children?: Snippet
	}

	const { class: className, children, ...restProps }: Props = $props()
</script>

<div class={cn('mt-4 flex w-full items-center justify-between gap-4', className)} {...restProps}>
	{@render children?.()}
</div>
