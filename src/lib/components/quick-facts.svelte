<script lang='ts'>
	import type { FlightOutput } from '$lib/schema'

	interface Props {
		flight: FlightOutput
	}

	const { flight }: Props = $props()
</script>

<div>
	<div>
		<pre>
      <code>
{JSON.stringify(flight, null, 2)}
      </code>
		</pre>
	</div>
</div>
