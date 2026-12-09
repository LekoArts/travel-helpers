const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)')

// iOS Safari only applies :active (the press scale) while the page listens for touches.
document.addEventListener('touchstart', () => {}, { passive: true })
const NS = 'http://www.w3.org/2000/svg'

function svg(name, attrs = {}, parent) {
	const node = document.createElementNS(NS, name)
	for (const [key, value] of Object.entries(attrs))
		node.setAttribute(key, value)
	parent?.append(node)
	return node
}

// Swap an element's text through a short blurred fade, so the change reads as one thing changing.
function swapText(node, text) {
	if (node.textContent === text)
		return
	clearTimeout(node.swapTimer)
	node.classList.add('swapping')
	node.swapTimer = setTimeout(() => {
		node.textContent = text
		node.classList.remove('swapping')
	}, 130)
}

/* The map: lines, stations and what runs along them */

const POST = { x: 80, y: 300 }
const HUB = { x: 300, y: 300 }
const TEAL_Y = 210
const BLUE_Y = 300
const AMBER_Y = 390
const SOURCES_BOTTOM = 84

const TRACKS = {
	post: [POST, HUB],
	teal: [HUB, { x: 390, y: TEAL_Y }, { x: 970, y: TEAL_Y }],
	blue: [HUB, { x: 970, y: BLUE_Y }],
	amber: [HUB, { x: 390, y: AMBER_Y }, { x: 970, y: AMBER_Y }],
}

const STATIONS = [
	{ id: 'post', label: 'Trip post', sub: 'or a DM', ...POST, line: 'post', kind: 'post' },
	{ id: 'hub', label: 'Concierge', ...HUB, line: 'hub', kind: 'hub' },
	...[
		['flights', 'Flights'],
		['research', 'Destination research'],
		['transport', 'Transport'],
		['accommodation', 'Accommodation'],
		['food', 'Food'],
		['budget', 'Budget'],
		['requirements', 'Requirements'],
		['photography', 'Photography'],
	].map(([id, label], i) => ({ id, label, x: 450 + i * 70, y: TEAL_Y, line: 'teal', kind: 'agent' })),
	...[
		['p-research', 'Research', 420, 'agent'],
		['p-weather', 'Weather', 510, 'code'],
		['p-rank', 'Rank', 600, 'code'],
		['p-draft', 'Draft', 690, 'agent'],
		['p-check', 'Check', 780, 'code'],
		['p-repair', 'Repair', 870, 'agent'],
		['p-cost', 'Cost', 955, 'code'],
	].map(([id, label, x, kind]) => ({ id, label, x, y: BLUE_Y, line: 'blue', kind })),
	...[
		['w-weather', 'Weather rule', 510, 'code'],
		['w-hazards', 'Hazard rule', 630, 'code'],
		['w-events', 'Event scout', 750, 'agent'],
		['w-deals', 'Deal watch', 870, 'agent'],
		['clock', '07:00', 970, 'clock'],
	].map(([id, label, x, kind]) => ({ id, label, x, y: AMBER_Y, line: 'amber', kind })),
]
const at = Object.fromEntries(STATIONS.map(station => [station.id, station]))

function drawMap(root) {
	const sources = svg('g', { class: 'depot sources' }, root)
	svg('rect', { x: 420, y: 40, width: 570, height: 44, rx: 12 }, sources)
	svg('text', { x: 440, y: 67, class: 'name' }, sources).textContent = 'Outside sources'
	svg('text', { x: 572, y: 67 }, sources).textContent = 'maps, timetables, weather, guides, holidays, the web'

	const depot = svg('g', { class: 'depot knowledge' }, root)
	const link = svg('path', { class: 'link', d: `M${HUB.x} ${HUB.y + 22} V488` }, root)
	svg('rect', { x: 230, y: 488, width: 760, height: 56, rx: 14 }, depot)
	svg('text', { x: 254, y: 522, class: 'name' }, depot).textContent = 'Knowledge'
	svg('text', { x: 350, y: 522 }, depot).textContent = 'what the fleet keeps about trips, places and travelers'

	for (const [name, points] of Object.entries(TRACKS))
		svg('path', { 'class': `track track-${name}`, 'data-line': name, 'd': points.map((p, i) => `${i ? 'L' : 'M'}${p.x} ${p.y}`).join(' ') }, root)

	for (const station of STATIONS) {
		const g = svg('g', { 'class': `station ${station.line} ${station.kind}`, 'data-id': station.id }, root)
		const size = station.kind === 'hub' ? 17 : station.kind === 'post' ? 13 : 9
		svg('circle', { class: 'halo', cx: station.x, cy: station.y, r: size + 2 }, g)
		if (station.kind === 'code')
			svg('rect', { class: 'dot', x: station.x - 9, y: station.y - 9, width: 18, height: 18, rx: 3 }, g)
		else
			svg('circle', { class: 'dot', cx: station.x, cy: station.y, r: size }, g)
		if (station.kind === 'clock') {
			svg('path', { 'd': `M${station.x} ${station.y - 5} V${station.y} H${station.x + 4}`, 'fill': 'none', 'stroke': 'currentColor', 'stroke-width': 2, 'stroke-linecap': 'round', 'class': 'hand' }, g)
		}
		const text = svg('text', {}, g)
		text.textContent = station.label
		if (station.line === 'teal') {
			text.setAttribute('transform', `translate(${station.x + 4} ${station.y - 17}) rotate(-38)`)
		}
		else if (station.kind === 'hub') {
			text.setAttribute('x', station.x - 14)
			text.setAttribute('y', station.y + 44)
			text.setAttribute('text-anchor', 'end')
		}
		else {
			text.setAttribute('x', station.x)
			text.setAttribute('y', station.y + (station.kind === 'post' ? 38 : 33))
			text.setAttribute('text-anchor', 'middle')
		}
		if (station.sub) {
			const sub = svg('text', { 'x': station.x, 'y': station.y + 56, 'text-anchor': 'middle', 'class': 'sub' }, g)
			sub.textContent = station.sub
			sub.style.fontWeight = '400'
		}
	}

	const probe = svg('line', { class: 'probe', x1: 0, y1: 0, x2: 0, y2: 0, opacity: 0 })
	// Under the stations, so station names stay readable where it crosses them.
	root.insertBefore(probe, root.querySelector('.station'))
	const packet = svg('g', { class: 'packet', opacity: 0 }, root)
	const pill = svg('g', {}, packet)
	const pillBox = svg('rect', { height: 22, rx: 11, y: -38 }, pill)
	const pillText = svg('text', { 'y': -22.5, 'text-anchor': 'middle' }, pill)
	svg('circle', { r: 8 }, packet)

	return { packet, pillBox, pillText, probe, sources, depot, link }
}

function easeInOut(t) {
	return t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2
}

function pointAlong(points, distance) {
	for (let i = 1; i < points.length; i++) {
		const a = points[i - 1]
		const b = points[i]
		const length = Math.hypot(b.x - a.x, b.y - a.y)
		if (distance <= length || i === points.length - 1) {
			const t = length === 0 ? 1 : Math.min(1, distance / length)
			return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }
		}
		distance -= length
	}
	return points.at(-1)
}

function lengthOf(points) {
	let total = 0
	for (let i = 1; i < points.length; i++)
		total += Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y)
	return total
}

class Stopped extends Error {}

function setUpJourney() {
	const root = document.querySelector('#map')
	if (!root)
		return
	const parts = drawMap(root)
	const caption = document.querySelector('.caption')
	const count = document.querySelector('.step-count')
	const buttons = [...document.querySelectorAll('.scenario')]
	const pause = document.querySelector('.pause')
	let run = 0
	let paused = false
	let position = POST

	function frames(token, duration, onFrame) {
		return new Promise((resolve, reject) => {
			let elapsed = 0
			let last = performance.now()
			function frame(now) {
				if (token !== run)
					return reject(new Stopped())
				if (!paused)
					elapsed += Math.min(64, now - last)
				last = now
				const t = duration <= 0 ? 1 : Math.min(1, elapsed / duration)
				onFrame?.(t)
				if (t < 1)
					requestAnimationFrame(frame)
				else
					resolve()
			}
			requestAnimationFrame(frame)
		})
	}

	function place(point) {
		position = point
		parts.packet.setAttribute('transform', `translate(${point.x} ${point.y})`)
		// Station names on the teal line sit above it, so the label goes below there.
		const below = point.y < (TEAL_Y + BLUE_Y) / 2
		parts.pillBox.setAttribute('y', below ? 16 : -38)
		parts.pillText.setAttribute('y', below ? 31.5 : -22.5)
		// On small screens the map scrolls sideways: keep the dot in view.
		const frame = root.closest('.map-scroll')
		if (frame.scrollWidth > frame.clientWidth)
			frame.scrollLeft = point.x * (root.clientWidth / 1040) - frame.clientWidth / 2
	}

	function label(text) {
		parts.pillText.textContent = text
		const width = parts.pillText.getComputedTextLength() + 22
		parts.pillBox.setAttribute('width', width)
		parts.pillBox.setAttribute('x', -width / 2)
	}

	function hit(id) {
		const node = root.querySelector(`.station[data-id="${id}"]`)
		node.classList.remove('hit')
		void node.getBoundingClientRect()
		node.classList.add('hit', 'seen')
	}

	function say(step, total, text) {
		count.textContent = `${step} of ${total}`
		caption.classList.add('swap')
		setTimeout(() => {
			caption.textContent = text
			caption.classList.remove('swap')
		}, reduceMotion.matches ? 0 : 140)
	}

	function dwell(text) {
		const words = text.split(/\s+/).length
		return 900 + words * 190
	}

	function focusOn(lines, ids) {
		root.setAttribute('data-focus', '')
		for (const node of root.querySelectorAll('.on'))
			node.classList.remove('on')
		for (const line of lines)
			root.querySelector(`.track[data-line="${line}"]`).classList.add('on')
		for (const id of ids)
			root.querySelector(`.station[data-id="${id}"]`).classList.add('on')
	}

	function reset() {
		for (const node of root.querySelectorAll('.fail, .fixed, .hit, .seen'))
			node.classList.remove('fail', 'fixed', 'hit', 'seen')
		parts.link.classList.remove('lit')
		parts.sources.classList.remove('lit')
		parts.depot.classList.remove('lit')
		parts.probe.setAttribute('opacity', 0)
	}

	function director(token) {
		const move = async (...points) => {
			const route = [position, ...points]
			const length = lengthOf(route)
			const duration = reduceMotion.matches ? 0 : Math.max(450, Math.min(1700, length * 2.4))
			await frames(token, duration, t => place(pointAlong(route, easeInOut(t) * length)))
			place(points.at(-1))
		}
		const wait = ms => frames(token, ms)
		const probe = async (from) => {
			const line = parts.probe
			line.setAttribute('x1', from.x - 3)
			line.setAttribute('x2', from.x - 3)
			line.setAttribute('y1', from.y - 12)
			line.setAttribute('opacity', 1)
			await frames(token, reduceMotion.matches ? 0 : 520, (t) => {
				line.setAttribute('y2', from.y - 12 - easeInOut(t) * (from.y - 12 - SOURCES_BOTTOM))
			})
			parts.sources.classList.add('lit')
		}
		return { move, wait, probe }
	}

	const scenarios = {
		async ask(token) {
			const { move, wait, probe } = director(token)
			const steps = 5
			focusOn(['post', 'teal'], ['post', 'hub', 'transport'])
			place(POST)
			label('Question')
			parts.packet.setAttribute('opacity', 1)
			let text = 'Someone asks in the trip\'s post how to get from the airport to the old town.'
			say(1, steps, text)
			hit('post')
			await wait(dwell(text))

			text = 'The concierge reads the trip. It answers quick questions itself and asks one specialist for the rest.'
			say(2, steps, text)
			await move(HUB)
			hit('hub')
			await wait(dwell(text))

			text = 'Before transport starts, code hands it what Knowledge already holds about this trip and this city.'
			say(3, steps, text)
			await move({ x: 390, y: TEAL_Y }, at.transport)
			hit('transport')
			parts.depot.classList.add('lit')
			parts.link.classList.add('lit')
			await wait(dwell(text))

			text = 'Transport looks up the real timetable and measures the walk. Each fact keeps its source and the date it was read.'
			say(4, steps, text)
			parts.depot.classList.remove('lit')
			parts.link.classList.remove('lit')
			label('Timetable')
			await probe(at.transport)
			await wait(dwell(text))

			text = 'The answer goes back through the concierge into the post, with its links, prices and dates intact.'
			say(5, steps, text)
			parts.probe.setAttribute('opacity', 0)
			parts.sources.classList.remove('lit')
			parts.depot.classList.remove('lit')
			parts.link.classList.remove('lit')
			label('Answer')
			await move({ x: 390, y: TEAL_Y }, HUB)
			hit('hub')
			await move(POST)
			hit('post')
		},

		async plan(token) {
			const { move, wait } = director(token)
			const steps = 8
			const ids = STATIONS.filter(station => station.line === 'blue').map(station => station.id)
			focusOn(['post', 'blue'], ['post', 'hub', ...ids])
			place(POST)
			label('Plan two days')
			parts.packet.setAttribute('opacity', 1)
			let text = 'Someone asks for a plan for two days, with a dinner already booked.'
			say(1, steps, text)
			hit('post')
			await wait(dwell(text))

			text = 'The concierge starts a day plan. From here on, the plan follows fixed steps.'
			say(2, steps, text)
			await move(HUB)
			hit('hub')
			await wait(dwell(text) - 600)

			text = 'Destination research gathers places worth a visit, while code reads the weather and public holidays.'
			say(3, steps, text)
			label('Places')
			await move(at['p-research'])
			hit('p-research')
			await move(at['p-weather'])
			hit('p-weather')
			await wait(dwell(text) - 600)

			text = 'Code drops places the travelers have already seen and sorts the rest by their interests.'
			say(4, steps, text)
			await move(at['p-rank'])
			hit('p-rank')
			await wait(dwell(text) - 400)

			text = 'The itinerary agent writes the days as data, with the dinner fixed in place.'
			say(5, steps, text)
			label('Draft')
			await move(at['p-draft'])
			hit('p-draft')
			await wait(dwell(text) - 400)

			text = 'Code checks every stop: opening hours, travel times, the booking, the walking limit. One museum is closed on Mondays.'
			say(6, steps, text)
			await move(at['p-check'])
			hit('p-check')
			root.querySelector('.station[data-id="p-check"]').classList.add('fail')
			label('1 problem')
			await wait(dwell(text))

			text = 'The itinerary gets one chance to fix it. Code checks the new draft again, and costs are added up with dated exchange rates.'
			say(7, steps, text)
			label('Fixed draft')
			await move(at['p-repair'])
			hit('p-repair')
			await wait(350)
			await move(at['p-check'])
			hit('p-check')
			const check = root.querySelector('.station[data-id="p-check"]')
			check.classList.remove('fail')
			check.classList.add('fixed')
			label('Passes')
			await wait(700)
			label('Costs')
			await move(at['p-cost'])
			hit('p-cost')
			await wait(dwell(text) - 800)

			text = 'The checked plan arrives in the post. Whatever could not be confirmed is said plainly.'
			say(8, steps, text)
			label('Checked plan')
			await move(HUB)
			hit('hub')
			await move(POST)
			hit('post')
		},

		async watch(token) {
			const { move, wait } = director(token)
			const steps = 5
			focusOn(['post', 'amber'], ['post', 'hub', 'w-weather', 'w-hazards', 'w-events', 'w-deals', 'clock'])
			place(at.clock)
			label('Forecast')
			parts.packet.setAttribute('opacity', 1)
			let text = 'At 07:00 a weather watch wakes up. It runs every morning until the trip ends.'
			say(1, steps, text)
			hit('clock')
			await wait(dwell(text))

			text = 'Code compares the forecast with yesterday\'s. Nothing changed, so nothing happens: no model is asked and nothing is posted.'
			say(2, steps, text)
			await move(at['w-weather'])
			hit('w-weather')
			label('No change')
			await wait(dwell(text) - 800)
			parts.packet.setAttribute('opacity', 0)
			await wait(700)

			text = 'The next morning, Saturday gains a frost flag.'
			say(3, steps, text)
			place(at.clock)
			label('Frost on Saturday')
			parts.packet.setAttribute('opacity', 1)
			hit('clock')
			await move(at['w-weather'])
			hit('w-weather')
			await wait(dwell(text))

			text = 'The concierge decides whether the trip should hear it. It reads the finding as data and holds no tools while it does.'
			say(4, steps, text)
			await move({ x: 390, y: AMBER_Y }, HUB)
			hit('hub')
			await wait(dwell(text))

			text = 'The workflow posts it in the trip, once. Event scout and deal watch work the same way, but search for what changed.'
			say(5, steps, text)
			await move(POST)
			hit('post')
		},
	}

	async function play(name) {
		const token = ++run
		paused = false
		pause.hidden = false
		pause.textContent = 'Pause'
		pause.setAttribute('aria-pressed', 'false')
		for (const button of buttons)
			button.setAttribute('aria-pressed', String(button.dataset.scenario === name))
		reset()
		try {
			await scenarios[name](token)
			pause.hidden = true
		}
		catch (error) {
			if (!(error instanceof Stopped))
				throw error
		}
	}

	for (const button of buttons)
		button.addEventListener('click', () => play(button.dataset.scenario))

	pause.addEventListener('click', () => {
		paused = !paused
		pause.textContent = paused ? 'Resume' : 'Pause'
		pause.setAttribute('aria-pressed', String(paused))
	})

	const observer = new IntersectionObserver((entries) => {
		if (entries.some(entry => entry.isIntersecting)) {
			observer.disconnect()
			if (run === 0)
				setTimeout(() => run === 0 && play('ask'), 600)
		}
	}, { threshold: 0.5 })
	observer.observe(root)
}

/* The day being checked */

function setUpDay() {
	const button = document.querySelector('.day-run')
	if (!button)
		return
	const stops = [...document.querySelectorAll('.day-stops li')]
	const foot = document.querySelector('.day-foot')
	const sleep = ms => new Promise(resolve => setTimeout(resolve, reduceMotion.matches ? Math.min(ms, 300) : ms))
	const names = stops.map(stop => stop.querySelector('.stop').textContent)

	// A click mid-check starts over instead of being ignored; the older run notices and stops.
	let current = 0
	button.addEventListener('click', async () => {
		const run = ++current
		const wait = async (ms) => {
			await sleep(ms)
			return run === current
		}
		stops.forEach((stop, i) => {
			stop.dataset.state = 'idle'
			for (const node of stop.querySelectorAll('.stop, .verdict')) {
				clearTimeout(node.swapTimer)
				node.classList.remove('swapping')
			}
			stop.querySelector('.stop').textContent = names[i]
		})
		foot.textContent = 'Checking…'
		if (!await wait(250))
			return
		let failed
		for (const stop of stops) {
			const verdict = stop.querySelector('.verdict')
			stop.dataset.state = 'checking'
			if (!await wait(180))
				return
			if (stop.dataset.fail) {
				failed = stop
				verdict.textContent = stop.dataset.fail
				stop.dataset.state = 'bad'
			}
			else {
				verdict.textContent = verdict.dataset.ok
				stop.dataset.state = 'ok'
			}
			if (!await wait(stop.dataset.fail ? 500 : 120))
				return
		}
		if (failed) {
			foot.textContent = 'One stop fails. The itinerary gets one chance to fix it.'
			if (!await wait(1500))
				return
			swapText(failed.querySelector('.stop'), failed.dataset.fixedName)
			swapText(failed.querySelector('.verdict'), failed.dataset.fix)
			failed.dataset.state = 'fixed'
			if (!await wait(200))
				return
			foot.textContent = 'Checked again: every stop passes. Walking: 6.8 of 8 km.'
		}
		button.textContent = 'Check again'
	})
}

/* The weather watch */

function setUpForecast() {
	const toggle = document.querySelector('.frost-toggle')
	if (!toggle)
		return
	const figure = toggle.closest('.forecast')
	const temp = figure.querySelector('.temp')
	const warm = temp.textContent
	toggle.addEventListener('change', () => {
		figure.classList.toggle('frozen', toggle.checked)
		swapText(temp, toggle.checked ? temp.dataset.cold : warm)
	})
}

/* Who sees what in Knowledge */

function setUpMemory() {
	const group = document.querySelector('.roles')
	if (!group)
		return
	const options = [...group.querySelectorAll('[role="radio"]')]
	const areas = [...document.querySelectorAll('.area')]

	function select(option, focus) {
		const role = option.dataset.role
		for (const other of options) {
			const on = other === option
			other.setAttribute('aria-checked', String(on))
			other.tabIndex = on ? 0 : -1
		}
		for (const area of areas) {
			const access = area.dataset[`access${role[0].toUpperCase()}${role.slice(1)}`]
			area.dataset.level = access === 'No access' ? 'none' : access === 'Reads' ? 'read' : 'write'
			swapText(area.querySelector(':scope > .access'), access)
		}
		if (focus)
			option.focus()
	}

	options.forEach((option, i) => {
		option.addEventListener('click', () => select(option))
		option.addEventListener('keydown', (event) => {
			const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key]
			if (!step)
				return
			event.preventDefault()
			select(options[(i + step + options.length) % options.length], true)
		})
	})
	select(options[0])
}

setUpJourney()
setUpDay()
setUpForecast()
setUpMemory()
