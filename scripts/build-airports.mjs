#!/usr/bin/env node
// Builds src/lib/travel/data/airports.json from the OurAirports list (public
// domain, https://ourairports.com/data/): every airport with scheduled
// service and an IATA code. Run it by hand to refresh the list; nothing
// downloads it at run time.
//
//   node scripts/build-airports.mjs

import { writeFile } from 'node:fs/promises'
import process from 'node:process'

const SOURCE = 'https://davidmegginson.github.io/ourairports-data/airports.csv'
const TARGET = new URL('../src/lib/travel/data/airports.json', import.meta.url)
// Smaller is better known: two airports claiming one code keep the larger.
const SIZES = [
	'large_airport',
	'medium_airport',
	'small_airport',
	'seaplane_base',
	'heliport',
]

/** One CSV line into its fields. Quoted fields may hold commas and doubled quotes. */
function fields(line) {
	const out = []
	let field = ''
	let quoted = false
	for (let i = 0; i < line.length; i++) {
		const char = line[i]
		if (quoted) {
			if (char === '"' && line[i + 1] === '"') {
				field += '"'
				i++
			}
			else if (char === '"') {
				quoted = false
			}
			else {
				field += char
			}
		}
		else if (char === '"') {
			quoted = true
		}
		else if (char === ',') {
			out.push(field)
			field = ''
		}
		else {
			field += char
		}
	}
	out.push(field)
	return out
}

const res = await fetch(SOURCE)
if (!res.ok) {
	console.error(`OurAirports answered ${res.status}`)
	process.exit(1)
}
const changed = res.headers.get('last-modified')
const [head, ...lines] = (await res.text()).split(/\r?\n/).filter(Boolean)
const columns = fields(head)
const at = name => columns.indexOf(name)
for (const name of [
	'type',
	'name',
	'latitude_deg',
	'longitude_deg',
	'iso_country',
	'municipality',
	'scheduled_service',
	'iata_code',
]) {
	if (at(name) < 0) {
		console.error(`OurAirports has no column ${name} any more`)
		process.exit(1)
	}
}

const byCode = new Map()
for (const line of lines) {
	const row = fields(line)
	const code = row[at('iata_code')]
	const size = SIZES.indexOf(row[at('type')])
	const lat = Number(row[at('latitude_deg')])
	const lon = Number(row[at('longitude_deg')])
	if (row[at('scheduled_service')] !== 'yes' || !/^[A-Z]{3}$/.test(code) || size < 0 || !Number.isFinite(lat) || !Number.isFinite(lon))
		continue
	const known = byCode.get(code)
	if (known && known.size <= size)
		continue
	byCode.set(code, {
		size,
		row: [
			code,
			row[at('name')],
			row[at('municipality')],
			row[at('iso_country')],
			Math.round(lat * 1e4) / 1e4,
			Math.round(lon * 1e4) / 1e4,
			SIZES[size].replace('_airport', '').replace('_base', ''),
		],
	})
}

const airports = [
	...byCode.values(),
].map(entry => entry.row).sort((a, b) => a[0].localeCompare(b[0]))
const list = {
	source: {
		name: 'OurAirports',
		url: SOURCE,
		license: 'Public domain',
		date: (changed
			? new Date(changed)
			: new Date()).toISOString().slice(0, 10),
		columns: [
			'code',
			'name',
			'city',
			'country',
			'lat',
			'lon',
			'size',
		],
	},
	airports,
}
// One airport a line, so a refresh shows as a readable diff.
const body = `{\n"source": ${JSON.stringify(list.source)},\n"airports": [\n${airports.map(row => JSON.stringify(row)).join(',\n')}\n]\n}\n`
await writeFile(TARGET, body)
console.log(`${airports.length} airports, list of ${list.source.date}, ${Math.round(body.length / 1024)} kB`)
