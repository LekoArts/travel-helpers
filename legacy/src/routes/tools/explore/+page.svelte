<script lang='ts'>
	import {
		Conversation,
		ConversationContent,
		ConversationEmptyState,
		ConversationScrollButton,
	} from '$lib/components/ai-elements/conversation'
	import {
		Message,
		MessageContent,
		MessageResponse,
	} from '$lib/components/ai-elements/new-message'
	import {
		PromptInput,
		PromptInputBody,
		PromptInputSubmit,
		PromptInputTextarea,
	} from '$lib/components/ai-elements/prompt-input'
	import { Chat } from '@ai-sdk/svelte'
	import { MessageSquare } from '@lucide/svelte'
	import { DefaultChatTransport } from 'ai'

	let input = $state('')
	const { data } = $props()
	const messages = $derived(data.initialMessages)

	const chat = new Chat({
		transport: new DefaultChatTransport({
			api: '/api/chat/explore',
		}),
		get messages() {
			return messages
		},
	})
</script>
<div class='max-w-4xl mx-auto relative flex flex-col h-[calc(100vh-var(--header-height))]'>
	<div class='flex-1 overflow-y-auto p-6 pb-0 list-inside'>
		<Conversation>
			<ConversationContent>
				{#if chat.messages.length === 0}
					<ConversationEmptyState
						description='The agent will help you explore new travel destinations'
						title='Start a conversation'
					>
						{#snippet icon()}
							<MessageSquare class='size-6' />
						{/snippet}
					</ConversationEmptyState>
				{:else}
					{#each chat.messages as message (message.id)}
						<Message from={message.role}>
							<MessageContent>
								{#each message.parts as part, i (i)}
									{#if part.type === 'text'}
										<MessageResponse content={part.text} />
									{/if}
								{/each}
							</MessageContent>
						</Message>
					{/each}
				{/if}
			</ConversationContent>
			<ConversationScrollButton />
		</Conversation>
	</div>
	<div class='sticky bottom-0 bg-background p-4'>
		<PromptInput onSubmit={(_msg, event) => {
			event.preventDefault()
			chat.sendMessage({ text: input })
			input = ''
		}} class='w-full max-w-2xl mx-auto relative'>
			<PromptInputBody>
				<PromptInputTextarea
					bind:value={input}
					placeholder='Say something...'
					class='pr-12'
				/>
			</PromptInputBody>
			<PromptInputSubmit
				status={chat.status === 'streaming' ? 'streaming' : 'idle'}
				disabled={!input.trim()}
				class='absolute bottom-1 right-1'
			/>
		</PromptInput>
	</div>
</div>
