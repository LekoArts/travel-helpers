<script lang='ts'>
	import type { StreamdownProps } from 'svelte-streamdown'
	import type { HTMLAttributes } from 'svelte/elements'
	import { cn } from '$lib/utils'
	import { Streamdown } from 'svelte-streamdown'

	type Props = {
		content: string
		class?: string
	} & Omit<StreamdownProps, 'content' | 'class'>
	& Omit<HTMLAttributes<HTMLDivElement>, 'content'>

	const { content, class: className, ...restProps }: Props = $props()
</script>

<div class={cn('size-full [&>*:first-child]:mt-0 [&>*:last-child]:mb-0', className)}>
	<Streamdown
		{content}
		baseTheme='shadcn'
		{...restProps}
	/>
</div>
