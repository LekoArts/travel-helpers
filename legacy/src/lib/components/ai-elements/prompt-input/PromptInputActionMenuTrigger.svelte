<script lang='ts'>
	import * as DropdownMenu from '$lib/components/ui/dropdown-menu/index.js'
	import PlusIcon from './PlusIcon.svelte'
	import PromptInputButton from './PromptInputButton.svelte'

	interface Props {
		class?: string
		children?: import('svelte').Snippet
	}

	const { class: className, children, ...props }: Props = $props()
</script>

<DropdownMenu.Trigger>
	<PromptInputButton class={className} {...props}>
		{#if children}
			{@render children()}
		{:else}
			<PlusIcon class='size-4' />
		{/if}
	</PromptInputButton>
</DropdownMenu.Trigger>
