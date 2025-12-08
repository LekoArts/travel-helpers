<script lang='ts'>
	import { Button, buttonVariants } from '$lib/components/ui/button'
	import * as Sidebar from '$lib/components/ui/sidebar'
	import PlusIcon from '@lucide/svelte/icons/plus'
	import XIcon from '@lucide/svelte/icons/x'

	type Item = {
		id: string
		title: string
		url: string
	}

	const { items = [] as Item[], onDelete }: { items?: Item[], onDelete?: (id: string) => void } = $props()
</script>

<Sidebar.Root class='top-(--header-height) h-[calc(100svh-var(--header-height))]!' variant='inset'>
	<Sidebar.Header>
		<Sidebar.Menu class='mt-1'>
			<a href='new' class={buttonVariants({ variant: 'default' })}>
				<PlusIcon /> New
			</a>
		</Sidebar.Menu>
	</Sidebar.Header>
	<Sidebar.Content>
		<Sidebar.Group>
			<Sidebar.GroupLabel>History</Sidebar.GroupLabel>
			<Sidebar.GroupContent>
				<Sidebar.Menu>
					{#each items as item (item.id)}
						<Sidebar.MenuItem>
							<Sidebar.MenuButton>
								{#snippet child({ props })}
									<a href={item.url} {...props} class='flex-1'>
										<span>{item.title}</span>
									</a>
								{/snippet}
							</Sidebar.MenuButton>
							{#if onDelete}
								<Button
									variant='ghost'
									size='icon'
									class='h-8 w-8'
									onclick={() => onDelete(item.id)}
								>
									<XIcon class='h-4 w-4' />
									<span class='sr-only'>Delete trip</span>
								</Button>
							{/if}
						</Sidebar.MenuItem>
					{/each}
				</Sidebar.Menu>
			</Sidebar.GroupContent>
		</Sidebar.Group>
	</Sidebar.Content>
</Sidebar.Root>
