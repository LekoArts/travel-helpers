<script lang='ts'>
	import AppSidebar from '$lib/components/app-sidebar.svelte'
	import { RangeCalendar } from '$lib/components/ui/range-calendar'
	import * as Sidebar from '$lib/components/ui/sidebar'
	import { getLocalTimeZone, today } from '@internationalized/date'

	const items = [
		{ title: 'Trip to Paris', url: '/trips/paris' },
		{ title: 'Business Trip to NYC', url: '/trips/nyc' },
		{ title: 'Family Vacation to Hawaii', url: '/trips/hawaii' },
	]

	const start = today(getLocalTimeZone())
	const end = start.add({ days: 7 })

	let value = $state({
		start,
		end,
	})

	$inspect('Selected date range:', value)
</script>

<AppSidebar {items} />
<Sidebar.Inset>
	<main>
		<RangeCalendar locale='gb-GB' numberOfMonths={2} bind:value class='rounded-md border' />
	</main>
</Sidebar.Inset>
