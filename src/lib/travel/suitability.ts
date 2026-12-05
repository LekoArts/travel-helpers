/**
 * When a day's weather gets a flag. One table, so a rule can be read and changed in one place.
 * Each limit is the first value that is flagged.
 */
export const LIMITS = {
	/** Rain or snow over the day, in mm: more than a shower. */
	rainMm: 5,
	/** Chance of any rain in percent, counted when at least `rainChanceMm` is expected. */
	rainChance: 70,
	rainChanceMm: 1,
	/** Wind in km/h: a gale, Beaufort 8. */
	stormKmh: 62,
	/** Wind in km/h: a strong breeze, Beaufort 6. Umbrellas turn inside out. */
	windKmh: 39,
	/** The day's high in °C. */
	heatC: 32,
	/** The day's high in °C: it does not get above freezing. */
	coldC: 0,
	/** European air quality index: "poor" begins here. */
	poorAir: 60,
	/** UV index: "very high" on the WHO scale. */
	highUv: 8,
} as const

export type FlagName = 'rain' | 'storm' | 'heat' | 'cold' | 'wind' | 'poor-air' | 'high-uv'

/** Why a day is flagged: the number that crossed the limit. */
export interface DayFlag {
	flag: FlagName
	value: number
	unit: 'mm' | '%' | 'km/h' | '°C' | 'EAQI' | 'UV index'
	/** The limit the value reached. */
	limit: number
	/** Set when words, not the number, raised the flag: a thunderstorm in the forecast. */
	because?: string
}

/** The numbers of a forecast day that the flags are decided from. */
export interface DayWeather {
	conditions: string
	highC: number
	lowC: number
	rainMm: number
	rainChance: number | null
	windKmh: number
	uvIndex: number | null
}

/** A day's air, as far as the flags need it. */
export interface DayAir {
	europeanAqi: number | null
	uvIndex?: number | null
}

/**
 * The flags a day's weather earns, decided by the table above and nothing else.
 * A value that is unknown raises no flag. A gale is a storm, not also wind.
 */
export function judgeDay(day: DayWeather, air?: DayAir): DayFlag[] {
	const flags: DayFlag[] = []

	if (day.rainMm >= LIMITS.rainMm) {
		flags.push({
			flag: 'rain',
			value: day.rainMm,
			unit: 'mm',
			limit: LIMITS.rainMm,
		})
	}
	else if (day.rainChance !== null && day.rainChance >= LIMITS.rainChance && day.rainMm >= LIMITS.rainChanceMm) {
		flags.push({
			flag: 'rain',
			value: day.rainChance,
			unit: '%',
			limit: LIMITS.rainChance,
		})
	}

	if (day.windKmh >= LIMITS.stormKmh) {
		flags.push({
			flag: 'storm',
			value: day.windKmh,
			unit: 'km/h',
			limit: LIMITS.stormKmh,
		})
	}
	else if (day.conditions === 'thunderstorm') {
		flags.push({
			flag: 'storm',
			value: day.windKmh,
			unit: 'km/h',
			limit: LIMITS.stormKmh,
			because: 'thunderstorm',
		})
	}
	else if (day.windKmh >= LIMITS.windKmh) {
		flags.push({
			flag: 'wind',
			value: day.windKmh,
			unit: 'km/h',
			limit: LIMITS.windKmh,
		})
	}

	if (day.highC >= LIMITS.heatC) {
		flags.push({
			flag: 'heat',
			value: day.highC,
			unit: '°C',
			limit: LIMITS.heatC,
		})
	}
	if (day.highC <= LIMITS.coldC) {
		flags.push({
			flag: 'cold',
			value: day.highC,
			unit: '°C',
			limit: LIMITS.coldC,
		})
	}

	return [
		...flags,
		...judgeAir({
			europeanAqi: air?.europeanAqi ?? null,
			uvIndex: Math.max(day.uvIndex ?? -1, air?.uvIndex ?? -1),
		}),
	]
}

/** The flags the air alone earns: poor air and very high UV. */
export function judgeAir(air: DayAir): DayFlag[] {
	const flags: DayFlag[] = []
	if (air.europeanAqi !== null && air.europeanAqi >= LIMITS.poorAir) {
		flags.push({
			flag: 'poor-air',
			value: air.europeanAqi,
			unit: 'EAQI',
			limit: LIMITS.poorAir,
		})
	}
	if (air.uvIndex != null && air.uvIndex >= LIMITS.highUv) {
		flags.push({
			flag: 'high-uv',
			value: air.uvIndex,
			unit: 'UV index',
			limit: LIMITS.highUv,
		})
	}
	return flags
}
