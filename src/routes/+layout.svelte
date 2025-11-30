<script lang='ts'>
	import favicon from '$lib/assets/favicon.svg'
	import AppSidebar from '$lib/components/app-sidebar.svelte'
	import { Separator } from '$lib/components/ui/separator'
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
<Sidebar.Provider>
	<AppSidebar />
	<Sidebar.Inset>
		<header class='flex h-16 shrink-0 items-center gap-2'>
			<div class='flex items-center gap-2 px-4'>
				<Sidebar.Trigger class='-ms-1' />
				<Separator orientation='vertical' class='me-2 data-[orientation=vertical]:h-4' />
				test
			</div>
		</header>
		<main>
			{@render children()}
		</main>
	</Sidebar.Inset>
</Sidebar.Provider>
