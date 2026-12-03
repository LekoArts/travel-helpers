<script lang='ts'>
	import Badge from '$lib/components/ui/badge/badge.svelte'

	const { children, title } = $props()
</script>

<div class='flex flex-row flex-wrap gap-x-4 gap-y-2 border rounded-lg p-1'>
	<div class='flex items-center lg:min-w-20'><Badge variant='secondary' class='rounded-md'>{title}</Badge></div>
	{@render children?.()}
</div>
