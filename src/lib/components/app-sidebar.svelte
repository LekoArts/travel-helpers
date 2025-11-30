<script lang='ts'>
	import Button from '$lib/components/ui/button/button.svelte'
	import * as Sidebar from '$lib/components/ui/sidebar'
	import PlusIcon from '@lucide/svelte/icons/plus'

	// Menu items.
	const items = [
		{
			title: 'Home',
			url: '#',
		},
	]
</script>

<Sidebar.Root variant='inset'>
	<Sidebar.Header>
		<Sidebar.Menu class='mt-1'>
			<Button>
				<PlusIcon /> New
			</Button>
		</Sidebar.Menu>
	</Sidebar.Header>
	<Sidebar.Content>
		<Sidebar.Group>
			<Sidebar.GroupLabel>History</Sidebar.GroupLabel>
			<Sidebar.GroupContent>
				<Sidebar.Menu>
					{#each items as item (item.title)}
						<Sidebar.MenuItem>
							<Sidebar.MenuButton>
								{#snippet child({ props })}
									<a href={item.url} {...props}>
										<span>{item.title}</span>
									</a>
								{/snippet}
							</Sidebar.MenuButton>
						</Sidebar.MenuItem>
					{/each}
				</Sidebar.Menu>
			</Sidebar.GroupContent>
		</Sidebar.Group>
	</Sidebar.Content>
</Sidebar.Root>
