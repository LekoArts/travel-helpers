<script lang='ts'>
	import type { HTMLAttributes } from 'svelte/elements'
	import * as NavigationMenu from '$lib/components/ui/navigation-menu/index.js'
	import { IsMobile } from '$lib/hooks/is-mobile.svelte'
	import { cn } from '$lib/utils.js'

	const isMobile = new IsMobile()

	const components: { title: string, href: string, description: string }[] = [
		{
			title: 'Explore',
			href: '/tools/explore',
			description:
				'Discover new travel destinations based on your preferences and interests',
		},
	]

	type ListItemProps = HTMLAttributes<HTMLAnchorElement> & {
		title: string
		href: string
		content: string
	}
</script>

{#snippet ListItem({
	title,
	content,
	href,
	class: className,
	...restProps
}: ListItemProps)}
	<li>
		<NavigationMenu.Link>
			{#snippet child()}
				<a
					{href}
					class={cn(
						'hover:bg-accent hover:text-accent-foreground focus:bg-accent focus:text-accent-foreground block space-y-1 rounded-md p-3 leading-none no-underline transition-colors outline-none select-none',
						className,
					)}
					{...restProps}
				>
					<div class='text-sm leading-none font-medium'>{title}</div>
					<p class='text-muted-foreground line-clamp-2 text-sm leading-snug'>
						{content}
					</p>
				</a>
			{/snippet}
		</NavigationMenu.Link>
	</li>
{/snippet}

<NavigationMenu.Root aria-label='Secondary navigation' viewport={isMobile.current}>
	<NavigationMenu.List class='flex-wrap'>
		<NavigationMenu.Item>
			<NavigationMenu.Trigger>Tools</NavigationMenu.Trigger>
			<NavigationMenu.Content>
				<ul
					class='grid w-75 gap-2 p-2 sm:w-100 md:w-125 md:grid-cols-2 lg:w-150'
				>
					{#each components as component, i (i)}
						{@render ListItem({
							href: component.href,
							title: component.title,
							content: component.description,
						})}
					{/each}
				</ul>
			</NavigationMenu.Content>
		</NavigationMenu.Item>
	</NavigationMenu.List>
</NavigationMenu.Root>
