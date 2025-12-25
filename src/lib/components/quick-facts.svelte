<script lang='ts'>
	import type { FlightOutput, QuickFactsOutput } from '$lib/schema'

	interface Props {
		flight: FlightOutput
		quickFacts: QuickFactsOutput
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
