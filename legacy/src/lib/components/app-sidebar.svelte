<script lang='ts'>
	import { buttonVariants } from '$lib/components/ui/button'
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

<Sidebar.Root class='top-(--header-height) h-[calc(100svh-var(--header-height))]!' variant='sidebar'>
	<Sidebar.Header>
		<Sidebar.Menu class='mt-2 px-2'>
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
									<a href={item.url} {...props}>
										{item.title}
									</a>
								{/snippet}
							</Sidebar.MenuButton>
							{#if onDelete}
								<Sidebar.MenuAction
									onclick={() => onDelete(item.id)}
								>
									<XIcon class='hover:cursor-pointer ' />
									<span class='sr-only'>Delete trip</span>
								</Sidebar.MenuAction>
							{/if}
						</Sidebar.MenuItem>
					{/each}
				</Sidebar.Menu>
			</Sidebar.GroupContent>
		</Sidebar.Group>
	</Sidebar.Content>
</Sidebar.Root>
