<script lang='ts'>
	import { page } from '$app/state'
	import { buttonVariants } from '$lib/components/ui/button'
	import * as Sidebar from '$lib/components/ui/sidebar'
	import { getFirstURLSegment } from '$lib/utils'

	const NAVIGATION = [
		{
			label: 'Single Stop',
			href: '/single-stop/new',
		},
		{
			label: 'Multi Stop',
			href: '/multi-stop/new',
		},
	]
</script>

<header class='bg-background sticky top-0 z-50 flex w-full items-center border-b'>
	<div class='h-(--header-height) flex w-full items-center gap-2 px-4'>
		<nav aria-label='Primary Navigation'>
			<ul class='flex flex-row gap-2'>
				{#each NAVIGATION as item}
					<li>
						<a
							class={getFirstURLSegment(page.url.pathname) === getFirstURLSegment(item.href)
								? buttonVariants({ variant: 'outline' })
								: buttonVariants({ variant: 'ghost' })}
							href={item.href}
						>{item.label}</a
						>
					</li>
				{/each}
			</ul>
		</nav>
	</div>
	<Sidebar.Trigger class='mr-2 block md:hidden' />
</header>
