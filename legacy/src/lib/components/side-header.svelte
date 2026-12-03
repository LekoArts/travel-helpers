<script lang='ts'>
	import { page } from '$app/state'
	import { buttonVariants } from '$lib/components/ui/button'
	import * as Sidebar from '$lib/components/ui/sidebar'
	import { IsMobile } from '$lib/hooks/is-mobile.svelte'
	import { getFirstURLSegment } from '$lib/utils'
	import ThemeToggle from './theme-toggle.svelte'
	import ToolsNavigation from './tools-navigation.svelte'
	import Separator from './ui/separator/separator.svelte'

	const isMobile = new IsMobile()

	const NAVIGATION = [
		{
			label: 'Single',
			href: '/single-stop/new',
		},
		{
			label: 'Multi',
			href: '/multi-stop/new',
		},
	]
</script>

<header class='bg-background sticky top-0 z-50 flex w-full items-center border-b'>
	<div class='h-(--header-height) flex w-full items-center justify-between gap-2 px-4'>
		<div class='flex flex-row items-center gap-2'>
			<nav aria-label='Primary Navigation'>
				<ul class='flex flex-row gap-2'>
					{#each NAVIGATION as item}
						<li>
							<a
								class={getFirstURLSegment(page.url.pathname) === getFirstURLSegment(item.href)
									? buttonVariants({ variant: 'outline', size: isMobile.current ? 'sm' : 'default' })
									: buttonVariants({ variant: 'ghost', size: isMobile.current ? 'sm' : 'default' })}
								href={item.href}
							>{item.label}</a
							>
						</li>
					{/each}
				</ul>
			</nav>
			<Separator orientation='vertical' decorative class='h-8!' />
			<ToolsNavigation />
		</div>
		<div class='flex flex-row gap-2 lg:mr-2'>
			<ThemeToggle />
			<Sidebar.Trigger class='flex md:hidden h-8 md:h-9' />
		</div>
	</div>
</header>
