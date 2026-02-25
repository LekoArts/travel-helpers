<script lang='ts'>
	import type { PromptInputMessage } from './attachments-context.svelte.js'
	import { cn } from '$lib/utils'
	import { watch } from 'runed'
	import { onMount, untrack } from 'svelte'
	import {
		AttachmentsContext,

		setAttachmentsContext,
	} from './attachments-context.svelte.js'

	interface Props {
		class?: string
		accept?: string
		multiple?: boolean
		globalDrop?: boolean
		syncHiddenInput?: boolean
		clearOnSubmit?: boolean
		maxFiles?: number
		maxFileSize?: number // bytes
		onError?: (err: {
			code: 'max_files' | 'max_file_size' | 'accept'
			message: string
		}) => void
		onSubmit: (message: PromptInputMessage, event: SubmitEvent) => void | Promise<void>
		children?: import('svelte').Snippet
	}

	let {
		class: className,
		accept,
		multiple,
		globalDrop,
		syncHiddenInput,
		clearOnSubmit = true,
		maxFiles,
		maxFileSize,
		onError,
		onSubmit,
		children,
		...props
	}: Props = $props()

	let anchorRef = $state<HTMLSpanElement | null>(null)
	let formRef = $state<HTMLFormElement | null>(null)
	const attachmentsContext = new AttachmentsContext(
		(accept = untrack(() => accept)), (multiple = untrack(() => multiple)), (maxFiles = untrack(() => maxFiles)), (maxFileSize = untrack(() => maxFileSize)), (onError = untrack(() => onError)))

	// Find nearest form to scope drag & drop
	onMount(() => {
		const root = anchorRef?.closest('form')
		if (root instanceof HTMLFormElement) {
			formRef = root
		}
	})

	// Attach drop handlers on nearest form
	watch(
		() => formRef,
		(formRef) => {
			if (!formRef)
				return

			const onDragOver = (e: DragEvent) => {
				if (e.dataTransfer?.types?.includes('Files')) {
					e.preventDefault()
				}
			}

			const onDrop = (e: DragEvent) => {
				if (e.dataTransfer?.types?.includes('Files')) {
					e.preventDefault()
				}
				if (e.dataTransfer?.files && e.dataTransfer.files.length > 0) {
					attachmentsContext.add(e.dataTransfer.files)
				}
			}

			formRef.addEventListener('dragover', onDragOver)
			formRef.addEventListener('drop', onDrop)

			return () => {
				formRef?.removeEventListener('dragover', onDragOver)
				formRef?.removeEventListener('drop', onDrop)
			}
		},
	)

	// Global drop handlers
	watch(
		() => globalDrop,
		(globalDrop) => {
			if (!globalDrop)
				return

			const onDragOver = (e: DragEvent) => {
				if (e.dataTransfer?.types?.includes('Files')) {
					e.preventDefault()
				}
			}

			const onDrop = (e: DragEvent) => {
				if (e.dataTransfer?.types?.includes('Files')) {
					e.preventDefault()
				}
				if (e.dataTransfer?.files && e.dataTransfer.files.length > 0) {
					attachmentsContext.add(e.dataTransfer.files)
				}
			}

			document.addEventListener('dragover', onDragOver)
			document.addEventListener('drop', onDrop)

			return () => {
				document.removeEventListener('dragover', onDragOver)
				document.removeEventListener('drop', onDrop)
			}
		},
	)

	// Note: File input cannot be programmatically set for security reasons
	// The syncHiddenInput prop is no longer functional
	watch(
		() => attachmentsContext.files,
		() => {
			if (syncHiddenInput && attachmentsContext.fileInputRef) {
				// Clear the input when items are cleared
				if (attachmentsContext.files.length === 0) {
					attachmentsContext.fileInputRef.value = ''
				}
			}
		},
	)

	const handleChange = (event: Event) => {
		const target = event.currentTarget as HTMLInputElement
		if (target.files) {
			attachmentsContext.add(target.files)
		}
	}

	// Convert blob URLs to data URLs for proper serialization
	async function convertBlobUrlToDataUrl(url: string): Promise<string> {
		const response = await fetch(url)
		const blob = await response.blob()
		return new Promise((resolve, reject) => {
			const reader = new FileReader()
			reader.onloadend = () => resolve(reader.result as string)
			reader.onerror = reject
			reader.readAsDataURL(blob)
		})
	}

	const handleSubmit = async (event: SubmitEvent) => {
		event.preventDefault()

		const form = event.currentTarget as HTMLFormElement
		const formData = new FormData(form)
		const text = (formData.get('message') as string) || ''

		// Convert blob URLs to data URLs asynchronously
		const filesPromises = attachmentsContext.files.map(async ({ id, ...item }) => {
			if (item.url && item.url.startsWith('blob:')) {
				return {
					...item,
					url: await convertBlobUrlToDataUrl(item.url),
				}
			}
			return item
		})

		try {
			const files = await Promise.all(filesPromises)
			const result = onSubmit({ text, files }, event)

			// Handle both sync and async onSubmit
			if (result && typeof result === 'object' && 'then' in result) {
				await result
			}

			// Only clear if submission was successful
			if (clearOnSubmit) {
				attachmentsContext.clear()
				form.reset()
			}
		}
		catch (error) {
			// Don't clear on error - user may want to retry
			console.error('Submit failed:', error)
		}
	}

	setAttachmentsContext(attachmentsContext)
</script>

<span aria-hidden='true' class='hidden' bind:this={anchorRef}></span>
<input
	{accept}
	class='hidden'
	{multiple}
	onchange={handleChange}
	bind:this={attachmentsContext.fileInputRef}
	type='file'
/>
<form
	class={cn(
		'bg-background w-full divide-y overflow-hidden rounded-xl border shadow-sm',
		className,
	)}
	onsubmit={handleSubmit}
	{...props}
>
	{#if children}
		{@render children()}
	{/if}
</form>
