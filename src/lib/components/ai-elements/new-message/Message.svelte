<script lang='ts'>
	import type { Snippet } from 'svelte'
	import type { HTMLAttributes } from 'svelte/elements'
	import type { MessageRole } from './message-context.svelte.js'
	import { cn } from '$lib/utils'

	interface Props extends HTMLAttributes<HTMLDivElement> {
		from: MessageRole
		class?: string
		children: Snippet
	}

	const { from, class: className, children, ...restProps }: Props = $props()
</script>

<div
	class={cn(
		'group flex w-full max-w-[80%] flex-col gap-2 py-4',
		from === 'user' ? 'is-user ml-auto justify-end' : 'is-assistant',
		className,
	)}
	data-role={from}
	{...restProps}
>
	{@render children()}
</div>
