<script lang='ts'>
	import { buttonVariants } from '$lib/components/ui/button'
	import * as Empty from '$lib/components/ui/empty'
	import Plane from '@lucide/svelte/icons/plane'
	import PlusIcon from '@lucide/svelte/icons/plus'
</script>

<Empty.Root
	class='from-muted/50 to-background h-full bg-linear-to-b from-30%'
>
	<Empty.Header>
		<Empty.Media variant='icon'>
			<Plane />
		</Empty.Media>
		<Empty.Title>Let's plan a trip</Empty.Title>
		<Empty.Description>
			Where will your next adventure take you?
		</Empty.Description>
	</Empty.Header>
	<Empty.Content>
		<a href='/single-stop/new' class={buttonVariants({ variant: 'default' })}>
			<PlusIcon />
			New Trip
		</a>
	</Empty.Content>
</Empty.Root>
