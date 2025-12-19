<script lang='ts'>
	import type { WeatherData } from '$lib/mastra/weather'
	import { Badge } from '$lib/components/ui/badge'
	import * as Card from '$lib/components/ui/card'
	import CloudRainIcon from '@lucide/svelte/icons/cloud-rain'
	import MinusIcon from '@lucide/svelte/icons/minus'
	import SunIcon from '@lucide/svelte/icons/sun'
	import ThermometerIcon from '@lucide/svelte/icons/thermometer'
	import TrendingDownIcon from '@lucide/svelte/icons/trending-down'
	import TrendingUpIcon from '@lucide/svelte/icons/trending-up'

	interface Props {
		data: WeatherData | null
		loading?: boolean
		error?: string | null
	}

	const { data, loading = false }: Props = $props()

	function formatTemp(temp: number): string {
		return `${temp}°C`
	}

	function getTempTrendColor(interpretation: string) {
		if (interpretation === 'warmer')
			return 'text-orange-600'
		if (interpretation === 'colder')
			return 'text-blue-600'
		return 'text-foreground'
	}

	function getPrecipTrendColor(interpretation: string) {
		if (interpretation === 'wetter')
			return 'text-blue-600'
		if (interpretation === 'drier')
			return 'text-amber-600'
		return 'text-foreground'
	}

	const TempTrendIcon = $derived.by(() => {
		if (!data?.forecast)
			return MinusIcon
		const interpretation = data.forecast.interpretation.temperature
		if (interpretation === 'warmer')
			return TrendingUpIcon
		if (interpretation === 'colder')
			return TrendingDownIcon
		return MinusIcon
	})
</script>

{#if loading}
	<div class='rounded-lg border bg-card p-6'>
		<div class='flex items-center gap-2'>
			<div class='h-5 w-5 animate-spin rounded-full border-2 border-primary border-t-transparent'></div>
			<span class='text-sm text-muted-foreground'>Loading weather insights...</span>
		</div>
	</div>
{:else if data}
	<div class='space-y-4'>
		<Card.Root>
			<Card.Header>
				<h3 class='text-lg font-semibold'>
					Historical Weather (Last 5 Years)
				</h3>
			</Card.Header>

			<Card.Content class='grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4'>
				<div class='space-y-3'>
					<p class='text-xs text-muted-foreground flex items-center gap-2'><ThermometerIcon class='h-4 w-4' />Average Temperature</p>
					<p class='text-2xl font-bold'>{formatTemp(data.historical.avgMeanTemp)}</p>
					<p class='text-muted-foreground'>
						High: {formatTemp(data.historical.avgHighTemp)} • Low: {formatTemp(data.historical.avgLowTemp)}
					</p>
				</div>

				<div class='space-y-3'>
					<p class='text-xs text-muted-foreground flex items-center gap-2'>
						<CloudRainIcon class='h-4 w-4' />
						Precipitation
					</p>
					<p class='text-2xl font-bold'>{data.historical.avgPrecipitation} mm/day</p>
					<p class='text-muted-foreground'>
						{data.historical.rainyDaysPercentage}% rainy days
					</p>
				</div>

				<div class='space-y-3'>
					<p class='text-xs text-muted-foreground flex items-center gap-2'>
						<SunIcon class='h-4 w-4' />
						Sunny Days
					</p>
					<p class='text-2xl font-bold'>{data.historical.sunnyDaysPercentage}%</p>
					<p class='text-muted-foreground'>
						Clear or partly cloudy
					</p>
				</div>
			</Card.Content>
		</Card.Root>

		{#if data.forecast}
			{#if data.forecast.forecastType === 'unavailable'}
				<div class='rounded-lg border border-amber-200 bg-amber-50 dark:bg-amber-950 dark:border-amber-800 p-6'>
					<h3 class='text-lg font-semibold mb-2'>Forecast Unavailable</h3>
					<p class='text-sm text-muted-foreground'>
						{data.forecast.reason || 'Seasonal forecast not available for the selected dates'}
					</p>
				</div>
			{:else}
				<Card.Root>
					<Card.Header class='flex items-center justify-between'>
						<h3 class='text-lg font-semibold'>Seasonal Weather Forecast</h3>
						<Badge variant='outline'>{data.forecast.forecastType === 'weekly' ? 'Weekly Forecast (6 weeks)' : 'Monthly Forecast (7 months)'}</Badge>
					</Card.Header>

					<Card.Content class='grid grid-cols-1 md:grid-cols-2 gap-6'>
						<div class='rounded-lg dark:bg-background/50 dark:p-4'>
							<div class='flex items-center justify-between mb-2'>
								<p class='text-sm text-muted-foreground font-medium'>Temperature Outlook</p>
								<TempTrendIcon
									class='h-5 w-5 {getTempTrendColor(data.forecast.interpretation.temperature)}'
								/>
							</div>
							<p class='text-2xl font-bold {getTempTrendColor(data.forecast.interpretation.temperature)}'>
								{data.forecast.expectedTempAnomaly > 0 ? '+' : ''}{data.forecast.expectedTempAnomaly}°
							</p>
							<p class='text-sm text-muted-foreground mt-1'>
								Expected to be
								<span class='font-semibold {getTempTrendColor(data.forecast.interpretation.temperature)}'>
									{data.forecast.interpretation.temperature}
								</span>
								{#if data.forecast.interpretation.temperature !== 'normal'}
									than average
								{/if}
							</p>
						</div>

						<div class='rounded-lg dark:bg-background/50 dark:p-4'>
							<div class='flex items-center justify-between mb-2'>
								<p class='text-sm font-medium text-muted-foreground'>Precipitation Outlook</p>
								<CloudRainIcon class='h-5 w-5 {getPrecipTrendColor(data.forecast.interpretation.precipitation)}' />
							</div>
							<p class='text-2xl font-bold {getPrecipTrendColor(data.forecast.interpretation.precipitation)}'>
								{data.forecast.expectedPrecipitationAnomaly > 0 ? '+' : ''}{data.forecast.expectedPrecipitationAnomaly} mm
							</p>
							<p class='text-sm text-muted-foreground mt-1'>
								Expected to be
								<span class='font-semibold {getPrecipTrendColor(data.forecast.interpretation.precipitation)}'>
									{data.forecast.interpretation.precipitation}
								</span>
								{#if data.forecast.interpretation.precipitation !== 'normal'}
									than average
								{/if}
							</p>
						</div>
					</Card.Content>
				</Card.Root>
			{/if}
		{/if}
	</div>
{/if}
