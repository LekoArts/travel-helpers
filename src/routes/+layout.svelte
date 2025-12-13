<script lang='ts'>
	import favicon from '$lib/assets/favicon.svg'
	import SideHeader from '$lib/components/side-header.svelte'
	import * as Sidebar from '$lib/components/ui/sidebar'
	import { ModeWatcher } from 'mode-watcher'
	import './layout.css'

	const { children } = $props()
</script>

<svelte:head>
	<link rel='icon' href={favicon} />
	<title>Travel Helpers</title>
</svelte:head>

<ModeWatcher />
<div class='[--header-height:calc(--spacing(14))]'>
	<Sidebar.Provider class='flex flex-col'>
		<SideHeader />
		<div class='flex flex-1 pt-(--header-height)'>
			{@render children()}
		</div>
	</Sidebar.Provider>
</div>
