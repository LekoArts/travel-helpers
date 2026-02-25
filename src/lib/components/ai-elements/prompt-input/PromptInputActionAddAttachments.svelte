<script lang='ts'>
	import { getAttachmentsContext } from './attachments-context.svelte.js'
	import ImageIcon from './ImageIcon.svelte'
	import PromptInputActionMenuItem from './PromptInputActionMenuItem.svelte'

	interface Props {
		label?: string
		class?: string
	}

	const { label = 'Add photos or files', class: className, ...props }: Props = $props()

	const attachments = getAttachmentsContext()

	const handleSelect = (e: Event) => {
		e.preventDefault()
		attachments.openFileDialog()
	}
</script>

<PromptInputActionMenuItem class={className} onSelect={handleSelect} {...props}>
	<ImageIcon class='mr-2 size-4' />
	{label}
</PromptInputActionMenuItem>
