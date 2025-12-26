<script lang='ts'>
	import AppSidebar from '$lib/components/app-sidebar.svelte'
	import * as Sidebar from '$lib/components/ui/sidebar'

	const items = [
		{ id: 'paris', title: 'Trip to Paris', url: '/trips/paris' },
	]
</script>

<AppSidebar {items} />
<Sidebar.Inset>
	<main class='flex items-center justify-center h-full'>
		<img alt="" src='https://blob.gifcities.org/gifcities/45MJIYGOXNEVP533YKB4V752LYWGLLSA.gif' />
	</main>
</Sidebar.Inset>
