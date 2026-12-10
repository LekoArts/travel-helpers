// The Discord demo: a scripted conversation, played like a short film you can pause and replay.
{
	const figure = document.querySelector('.discord')
	const reduce = matchMedia('(prefers-reduced-motion: reduce)')

	const PEOPLE = {
		maya: { name: 'Maya', initial: 'M', avatar: '#d9822b' },
		jonas: { name: 'Jonas', initial: 'J', avatar: '#3ba55c' },
		concierge: { name: 'Concierge', bot: true },
	}
	const ME = 'maya'
	const TRIP = 'Lisbon in March'
	const FORUM_ICON = '<svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor"><path d="M4 4h12a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H9l-4 3v-3H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Zm16 4a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2h-1v3l-4-3h-4a2 2 0 0 1-1.7-1H16a4 4 0 0 0 4-4V8Z"/></svg>'
	const THREAD_ICON = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M9 3 6 21M18 3l-1.4 8M3 9h15M3 15h6"/><path d="M14 14h7v5h-3l-2 2v-2h-2z" fill="currentColor" stroke-width="1.5" stroke-linejoin="round"/></svg>'

	const CHAPTERS = {
		dm: {
			caption: 'In a DM, the concierge talks with you alone. It keeps what you tell it about yourself, and what is private stays in the DM.',
			time: [9, 41],
			steps: [
				{ view: 'dm' },
				{ say: 'maya', text: 'Hi! I fly from Berlin, and I love old trams and tile art.' },
				{ say: 'concierge', text: 'Hi Maya. I saved Berlin as your home airport and trams and tiles as things you like, so every trip starts from them.' },
				{ say: 'maya', text: 'Can you keep my hotel booking number? It\'s LX-4821.' },
				{ say: 'concierge', text: 'Saved to your private notes. Only you can see it, and I only bring it up here in our DM.' },
			],
		},
		post: {
			caption: 'Each forum post is one trip. Write what you know: the concierge saves it to the trip and asks what comes next.',
			time: [10, 12],
			steps: [
				{ view: 'forum' },
				{ press: 'new' },
				{ view: 'compose' },
				{ fill: 'title', text: TRIP },
				{ fill: 'body', text: 'Two of us, 13–14 March. Dinner is booked on the 13th at 20:00.' },
				{ tag: 'Planning' },
				{ press: 'post' },
				{ view: 'thread' },
				{ say: 'concierge', text: 'Saved to the trip: Lisbon, 13–14 March, two travelers, dinner booked on the 13th at 20:00. Shall I plan both days, or start with getting in from the airport?' },
				{ say: 'maya', text: 'Plan both days, please. At most 8 km of walking a day.' },
				{ say: 'concierge', text: 'Planning both days now. It takes a few minutes, and I\'ll post the plan here.' },
				{ divider: 'A few minutes later', minutes: 5 },
				{ say: 'concierge', text: '**Saturday 13 March**\n- 10:00 Alfama and the Santa Luzia viewpoint\n- 13:00 Lunch near Rossio\n- 15:00 National Tile Museum\n- 20:00 Dinner, your booked table\n**Sunday 14 March**\n- 09:30 Tram 28 up to Estrela\n- 13:00 Lunch in Campo de Ourique\n- 18:30 Sunset at São Pedro de Alcântara\nCode checked it: every stop is open at its time, walking is 6.8 and 5.9 km, about €340 for two.' },
			],
		},
		together: {
			after: 'post',
			caption: 'Everyone on the trip can write in the post. The concierge knows who said what, and answers two questions at once in one reply.',
			time: [10, 31],
			steps: [
				{ system: 'added', text: 'Jonas' },
				{ say: 'jonas', text: 'I land at 11:35 on Saturday. Will I make lunch?' },
				{ say: 'maya', text: 'And will it be warm enough to eat outside?' },
				{ say: 'concierge', text: '@Jonas Yes. The metro from the airport to Rossio takes about 27 minutes and runs every 7–8 minutes, so 13:00 works even with a slow bag belt.\n@Maya Mid-March in Lisbon usually reaches about 17 °C by day, with a fair chance of a shower. Outside works if you bring a layer.' },
				{ react: '👍', count: 2 },
				{ say: 'jonas', text: 'Perfect, see you at Rossio.' },
			],
		},
	}
	const ORDER = Object.keys(CHAPTERS)

	if (figure) {
		const buttons = [...document.querySelectorAll('.chapter')]
		const pause = document.querySelector('.chat-pause')
		const replay = document.querySelector('.chat-replay')
		const caption = document.querySelector('.chat-caption')
		const rail = figure.querySelector('.dc-rail')
		const side = figure.querySelector('.dc-side')
		const head = figure.querySelector('.dc-head')
		const stage = figure.querySelector('.dc-stage')
		const compose = figure.querySelector('.dc-compose')
		const field = figure.querySelector('.dc-field')
		const typing = figure.querySelector('.dc-typing')

		class Stopped extends Error {}
		let run = 0
		let paused = false
		let offscreen = true
		let started = false

		const escape = text => text.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c])
		const avatar = person => person.bot
			? '<span class="dc-av bot"><span class="mark-dot"></span></span>'
			: `<span class="dc-av" style="--av:${person.avatar}">${person.initial}</span>`
		const app = person => person.bot ? '<span class="dc-app">APP</span>' : ''

		// Discord's Markdown, just the parts the script uses: **bold**, "- " lists and @mentions.
		function markdown(text) {
			const inline = line => escape(line)
				.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
				.replace(/@(Maya|Jonas|Concierge)\b/g, '<span class="dc-mention">@$1</span>')
			let html = ''
			let list = false
			for (const line of text.split('\n')) {
				const item = line.startsWith('- ')
				if (item !== list)
					html += item ? '<ul>' : '</ul>'
				list = item
				html += item ? `<li>${inline(line.slice(2))}</li>` : `<p>${inline(line)}</p>`
			}
			return list ? `${html}</ul>` : html
		}
		const plain = text => text.replace(/\*\*/g, '').replace(/\n- /g, '; ').replace(/\n/g, ' ')

		function transcript() {
			const out = figure.querySelector('.chat-transcript')
			for (const name of ORDER) {
				const chapter = CHAPTERS[name]
				const section = document.createElement('div')
				const title = document.createElement('p')
				title.textContent = buttons.find(b => b.dataset.chapter === name).textContent
				const list = document.createElement('ul')
				const add = (text) => {
					const li = document.createElement('li')
					li.textContent = text
					list.append(li)
				}
				const form = {}
				for (const step of chapter.steps) {
					if (step.say)
						add(`${PEOPLE[step.say].name}: ${plain(step.text)}`)
					else if (step.fill)
						form[step.fill] = step.text
					else if (step.view === 'thread')
						add(`Maya starts a post in the trips forum, titled “${form.title}”: ${form.body}`)
					else if (step.system)
						add(`Maya adds ${step.text} to the post.`)
					else if (step.divider)
						add(`${step.divider}:`)
					else if (step.react)
						add(`Maya and Jonas react with a thumbs up.`)
				}
				section.append(title, list)
				out.append(section)
			}
		}

		/* One run of the film. `instant` builds the same end state with no waiting. */

		function player(token, instant) {
			const state = { view: null, thread: false, last: null, clock: [9, 41], form: {} }
			let log = null

			// A clock that stops while paused or scrolled away, and notices when a newer run replaced this one.
			const wait = ms => new Promise((resolve, reject) => {
				if (token !== run)
					return reject(new Stopped())
				if (instant || ms <= 0)
					return resolve()
				let elapsed = 0
				let last = performance.now()
				const frame = (now) => {
					if (token !== run)
						return reject(new Stopped())
					if (!paused && !offscreen)
						elapsed += Math.min(64, now - last)
					last = now
					if (elapsed >= ms)
						resolve()
					else
						requestAnimationFrame(frame)
				}
				requestAnimationFrame(frame)
			})

			const time = () => {
				const [h, m] = state.clock
				return `Today at ${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`
			}
			const tick = (minutes = 1) => {
				const total = state.clock[0] * 60 + state.clock[1] + minutes
				state.clock = [Math.floor(total / 60), total % 60]
			}
			const fresh = node => instant || node.classList.add('new')

			function follow() {
				if (log)
					log.scrollTo({ top: log.scrollHeight, behavior: instant || reduce.matches ? 'auto' : 'smooth' })
			}

			function drawSide() {
				const view = state.view
				for (const icon of rail.querySelectorAll('[data-rail]'))
					icon.classList.toggle('on', icon.dataset.rail === (view === 'dm' ? 'dm' : 'server'))
				if (view === 'dm') {
					side.innerHTML = `<div class="dc-side-head"><span class="dc-search">Find or start a conversation</span></div>
						<div class="dc-side-list">
							<p class="dc-group">Direct messages</p>
							<div class="dc-row on">${avatar(PEOPLE.concierge)}<span>Concierge${app(PEOPLE.concierge)}</span></div>
							<div class="dc-row">${avatar(PEOPLE.jonas)}<span>Jonas</span></div>
						</div>`
					return
				}
				side.innerHTML = `<div class="dc-side-head">Weekend crew</div>
					<div class="dc-side-list">
						<p class="dc-group">Text channels</p>
						<div class="dc-row"><span class="dc-glyph">#</span>general</div>
						<p class="dc-group">Trips</p>
						<div class="dc-row ${view === 'thread' ? '' : 'on'}"><span class="dc-glyph">${FORUM_ICON}</span>trips</div>
						${state.thread ? `<div class="dc-row dc-sub ${view === 'thread' ? 'on' : ''}">${TRIP}</div>` : ''}
					</div>`
				const sub = side.querySelector('.dc-sub')
				if (sub && view === 'thread' && !state.subShown) {
					state.subShown = true
					fresh(sub)
				}
			}

			function drawHead() {
				const view = state.view
				if (view === 'dm')
					head.innerHTML = `${avatar(PEOPLE.concierge)}<span>Concierge${app(PEOPLE.concierge)}</span>`
				else if (view === 'thread')
					head.innerHTML = `<span class="dc-glyph">${THREAD_ICON}</span><span>${TRIP}</span><span class="dc-dim">in trips</span>`
				else
					head.innerHTML = `<span class="dc-glyph">${FORUM_ICON}</span><span>trips</span><span class="dc-dim">One post per trip</span>`
			}

			const CARDS = `
				<div class="dc-card"><h4>Seoul in April</h4><p><b>Concierge:</b> Saved the plan for both days to the trip.</p><div class="dc-card-foot"><span class="dc-tags"><span class="dc-tag">Planning</span></span>18 messages</div></div>
				<div class="dc-card"><h4>Munich weekend</h4><p><b>Jonas:</b> All booked, thanks!</p><div class="dc-card-foot"><span class="dc-tags"><span class="dc-tag">Done</span></span>41 messages</div></div>`

			function view(name) {
				state.view = name
				state.last = null
				drawSide()
				drawHead()
				compose.hidden = name === 'forum' || name === 'compose'
				field.dataset.placeholder = name === 'dm' ? 'Message @Concierge' : `Message ${TRIP}`
				if (name === 'forum') {
					stage.innerHTML = `<div class="dc-forum"><div class="dc-forum-bar"><span class="dc-search">Search or create a post…</span><span class="dc-new" data-press="new">${FORUM_ICON} New Post</span></div>${CARDS}</div>`
					log = null
				}
				else if (name === 'compose') {
					stage.innerHTML = `<div class="dc-forum"><div class="dc-form">
						<label>Post title</label><div class="dc-box" data-fill="title" data-placeholder="Give it a title"></div>
						<label>Message</label><div class="dc-box tall" data-fill="body" data-placeholder="What's the trip?"></div>
						<div class="dc-tags"><span class="dc-tag" data-tag="Planning">Planning</span><span class="dc-tag">Done</span></div>
						<div class="dc-form-foot"><span class="dc-new" data-press="post">Post</span></div>
					</div>${CARDS}</div>`
					log = null
				}
				else {
					stage.innerHTML = '<div class="dc-log"></div>'
					log = stage.querySelector('.dc-log')
					if (name === 'thread') {
						state.thread = true
						drawSide()
						post(ME, state.form.body, { quiet: true })
					}
				}
			}

			function post(author, text, { quiet } = {}) {
				const person = PEOPLE[author]
				const cont = state.last === author
				const node = document.createElement('div')
				node.className = `dc-msg${cont ? ' cont' : ''}${new RegExp(`@${PEOPLE[ME].name}\\b`).test(text) ? ' mentioned' : ''}`
				node.innerHTML = `${avatar(person)}<div class="dc-body"><div class="dc-meta"><span class="dc-name">${person.name}${app(person)}</span><time>${time()}</time></div><div class="dc-text">${markdown(text)}</div></div>`
				if (!quiet)
					fresh(node)
				log.append(node)
				state.last = author
				follow()
			}

			async function typeInto(node, text) {
				node.classList.add('live')
				const per = Math.min(42, 1500 / text.length)
				for (let i = 1; i <= text.length; i++) {
					node.textContent = text.slice(0, i)
					await wait(per)
				}
				await wait(250)
				node.classList.remove('live')
			}

			async function say(author, text) {
				const person = PEOPLE[author]
				if (author === ME) {
					await typeInto(field, text)
					field.textContent = ''
				}
				else {
					typing.innerHTML = `<span class="dc-dots"><i></i><i></i><i></i></span><span><b>${person.name}</b> is typing…</span>`
					typing.classList.add('on')
					await wait(person.bot ? 1500 + Math.min(1500, text.length * 6) : 1100)
					typing.classList.remove('on')
				}
				post(author, text)
				tick()
				// Time to read it before anyone answers.
				await wait(Math.min(3600, 900 + text.length * 16))
			}

			async function press(name) {
				const button = stage.querySelector(`[data-press="${name}"]`)
				await wait(400)
				button.classList.add('press')
				await wait(160)
				button.classList.remove('press')
				await wait(260)
			}

			async function step(item) {
				if (item.view)
					view(item.view)
				else if (item.say)
					await say(item.say, item.text)
				else if (item.press)
					await press(item.press)
				else if (item.fill) {
					state.form[item.fill] = item.text
					await typeInto(stage.querySelector(`[data-fill="${item.fill}"]`), item.text)
				}
				else if (item.tag) {
					stage.querySelector(`[data-tag="${item.tag}"]`).classList.add('on')
					await wait(300)
				}
				else if (item.system) {
					const node = document.createElement('div')
					node.className = 'dc-system'
					node.innerHTML = `<span class="dc-arrow">→</span><span><b>${PEOPLE[ME].name}</b> added <b>${escape(item.text)}</b> to the thread. <time>${time()}</time></span>`
					fresh(node)
					log.append(node)
					state.last = null
					follow()
					await wait(1200)
				}
				else if (item.divider) {
					const node = document.createElement('div')
					node.className = 'dc-divider'
					node.textContent = item.divider
					fresh(node)
					log.append(node)
					state.last = null
					tick(item.minutes)
					follow()
					await wait(900)
				}
				else if (item.react) {
					const body = [...log.querySelectorAll('.dc-msg')].at(-1).querySelector('.dc-body')
					const row = document.createElement('div')
					row.className = 'dc-reactions'
					row.innerHTML = `<span class="dc-reaction">${item.react} <span>1</span></span>`
					body.append(row)
					follow()
					await wait(700)
					row.querySelector('.dc-reaction span').textContent = String(item.count)
					await wait(900)
				}
			}

			return {
				wait,
				async play(name) {
					const chapter = CHAPTERS[name]
					state.clock = [...chapter.time]
					for (const item of chapter.steps)
						await step(item)
				},
				// Pick up the story where an earlier chapter left it, without playing it again.
				async skip(name) {
					const saved = instant
					instant = true
					await this.play(name)
					instant = saved
				},
			}
		}

		function narrate(text) {
			caption.classList.add('swap')
			setTimeout(() => {
				caption.textContent = text
				caption.classList.remove('swap')
			}, reduce.matches ? 0 : 140)
		}

		function select(name) {
			for (const button of buttons)
				button.setAttribute('aria-pressed', String(button.dataset.chapter === name))
			narrate(CHAPTERS[name].caption)
		}

		function reset() {
			typing.classList.remove('on')
			field.textContent = ''
			field.classList.remove('live')
		}

		function setPaused(value) {
			paused = value
			pause.textContent = paused ? 'Resume' : 'Pause'
			pause.setAttribute('aria-pressed', String(paused))
			figure.toggleAttribute('data-paused', paused)
		}

		async function play(from) {
			const token = ++run
			const instant = reduce.matches
			started = true
			reset()
			setPaused(false)
			pause.hidden = instant
			replay.hidden = true
			const names = instant ? [from] : ORDER.slice(ORDER.indexOf(from))
			try {
				for (const name of names) {
					const film = player(token, instant)
					select(name)
					if (CHAPTERS[name].after)
						await film.skip(CHAPTERS[name].after)
					await film.play(name)
					if (name !== names.at(-1))
						await film.wait(2600)
				}
				pause.hidden = true
				replay.hidden = instant
			}
			catch (error) {
				if (!(error instanceof Stopped))
					throw error
			}
		}

		transcript()
		select('dm')

		for (const button of buttons)
			button.addEventListener('click', () => play(button.dataset.chapter))
		pause.addEventListener('click', () => setPaused(!paused))
		replay.addEventListener('click', () => play(ORDER[0]))

		// Start when the window is well in view; hold the clock whenever it scrolls away.
		new IntersectionObserver((entries) => {
			for (const entry of entries) {
				offscreen = !entry.isIntersecting
				if (entry.intersectionRatio >= 0.35 && !started)
					play(ORDER[0])
			}
		}, { threshold: [0, 0.35] }).observe(figure)

		if (reduce.matches)
			play(ORDER[0])
	}
}
