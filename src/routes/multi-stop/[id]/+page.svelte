<script lang='ts'>
	import AppSidebar from '$lib/components/app-sidebar.svelte'
	import * as Sidebar from '$lib/components/ui/sidebar'

	const items = [
		{ id: 'paris', title: 'Trip to Paris', url: '/trips/paris' },
	]
</script>

<AppSidebar {items} />
<Sidebar.Inset>
	<main>
		<h1>Welcome to SvelteKit</h1>
		<p>Visit <a href='https://svelte.dev/docs/kit'>svelte.dev/docs/kit</a> to read the documentation</p>
	</main>
</Sidebar.Inset>
