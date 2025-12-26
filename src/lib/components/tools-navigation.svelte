<script lang='ts'>
	import type { HTMLAttributes } from 'svelte/elements'
	import * as NavigationMenu from '$lib/components/ui/navigation-menu/index.js'
	import { IsMobile } from '$lib/hooks/is-mobile.svelte'
	import { cn } from '$lib/utils.js'

	const isMobile = new IsMobile()

	const components: { title: string, href: string, description: string }[] = [
		{
			title: 'Alert Dialog',
			href: '/docs/components/alert-dialog',
			description:
				'A modal dialog that interrupts the user with important content and expects a response.',
		},
		{
			title: 'Hover Card',
			href: '/docs/components/hover-card',
			description:
				'For sighted users to preview content available behind a link.',
		},
		{
			title: 'Progress',
			href: '/docs/components/progress',
			description:
				'Displays an indicator showing the completion progress of a task, typically displayed as a progress bar.',
		},
		{
			title: 'Scroll-area',
			href: '/docs/components/scroll-area',
			description: 'Visually or semantically separates content.',
		},
		{
			title: 'Tabs',
			href: '/docs/components/tabs',
			description:
				'A set of layered sections of content—known as tab panels—that are displayed one at a time.',
		},
		{
			title: 'Tooltip',
			href: '/docs/components/tooltip',
			description:
				'A popup that displays information related to an element when the element receives keyboard focus or the mouse hovers over it.',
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
