// The Discord demo: a scripted conversation, played like a short film you can pause and replay.
{
	const figure = document.querySelector('.discord')
	const reduce = matchMedia('(prefers-reduced-motion: reduce)')

	const PEOPLE = {
		maya: { name: 'Maya', initial: 'M', avatar: '#d9822b' },
		jonas: { name: 'Jonas', initial: 'J', avatar: '#3ba55c' },
		concierge: { name: 'travel-helpers', spoken: 'The concierge', bot: true },
	}
	const ME = 'maya'
	const SERVER = 'Weekend crew'
	const FORUM = 'shared'
	const TRIP = 'Lisbon in March'
	const TAGS = ['Day Trip', 'Weekend Trip', 'Roadtrip']
	const OLD_POSTS = [
		{ title: 'Seoul in April', who: 'Maya', text: 'Seoul, 10 to 13 April, the two of us, staying near Seoul Station.', count: 49, ago: '2d ago' },
		{ title: 'Munich weekend', who: 'Jonas', text: 'Munich, 7 to 9 December. Christmas markets, and one museum if it rains.', count: 15, ago: '5d ago' },
	]

	// Small line icons, drawn to look like Discord's own.
	const PATHS = {
		forum: '<path fill="currentColor" stroke="none" d="M3 5.5A2.5 2.5 0 0 1 5.5 3h8A2.5 2.5 0 0 1 16 5.5v5a2.5 2.5 0 0 1-2.5 2.5H8l-3.5 3v-3A2.5 2.5 0 0 1 3 10.5Zm15 2.6a2.5 2.5 0 0 1 3 2.4v5a2.5 2.5 0 0 1-2 2.45V21l-3.4-3H11a2.5 2.5 0 0 1-2.3-1.5h4.8a4.5 4.5 0 0 0 4.5-4.5Z"/>',
		bubble: '<path fill="currentColor" stroke="none" d="M12 3c5 0 9 3.6 9 8s-4 8-9 8c-1.1 0-2.2-.2-3.2-.5L4 20l1.3-3.7A7.7 7.7 0 0 1 3 11c0-4.4 4-8 9-8Z"/>',
		search: '<circle cx="11" cy="11" r="6.5"/><path d="m20 20-4.4-4.4"/>',
		chev: '<path d="m7 10 5 5 5-5"/>',
		right: '<path d="m10 7 5 5-5 5"/>',
		plus: '<path d="M12 5v14M5 12h14"/>',
		x: '<path d="M6 6l12 12M18 6 6 18"/>',
		calendar: '<rect x="3.5" y="5" width="17" height="15" rx="2.5"/><path d="M3.5 10h17M8 3v4M16 3v4"/>',
		boost: '<path d="M12 3 4.5 7v6c0 4 3.2 7 7.5 8 4.3-1 7.5-4 7.5-8V7Z"/><path d="m12 8-3 4 3 4 3-4Z"/>',
		invite: '<circle cx="10" cy="8" r="3.5"/><path d="M3.5 20a6.5 6.5 0 0 1 13 0M19 8v6M16 11h6"/>',
		friends: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0"/><path d="M16 4.5a3.5 3.5 0 0 1 0 7M18.5 14a6.5 6.5 0 0 1 3 6"/>',
		shop: '<path d="M4 8h16l-1.2 11.2A2 2 0 0 1 16.8 21H7.2a2 2 0 0 1-2-1.8Z"/><path d="M8.5 8V6.5a3.5 3.5 0 0 1 7 0V8"/>',
		mic: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21"/>',
		headset: '<path d="M4 15v-3a8 8 0 0 1 16 0v3"/><rect x="3" y="14" width="4.5" height="6" rx="1.8"/><rect x="16.5" y="14" width="4.5" height="6" rx="1.8"/>',
		gear: '<circle cx="12" cy="12" r="3"/><path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3M5.3 5.3l2.1 2.1M16.6 16.6l2.1 2.1M5.3 18.7l2.1-2.1M16.6 7.4l2.1-2.1"/>',
		bell: '<path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15Z"/><path d="M10 20.5a2 2 0 0 0 4 0"/>',
		pin: '<path d="m14.5 3.5 6 6-3 1.5-3.5 3.5.5 4.5-2 2-4-4-4.5 4.5M7.5 11.5l-2-2 2-2 4.5.5 3.5-3.5Z"/>',
		people: '<circle cx="9" cy="8.5" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0M16 5a3.5 3.5 0 0 1 0 7M18.5 14.5a6.5 6.5 0 0 1 3 5.5"/>',
		info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5.5M12 7.5v.5"/>',
		dots: '<path d="M5 12h.01M12 12h.01M19 12h.01" stroke-width="3"/>',
		tag: '<path d="M3.5 12.5V4.5a1 1 0 0 1 1-1h8l8 8-9 9Z"/><circle cx="8.5" cy="8.5" r="1.3"/>',
		smile: '<circle cx="12" cy="12" r="9"/><path d="M8 14a4.5 4.5 0 0 0 8 0M9 9.5h.01M15 9.5h.01"/>',
		image: '<rect x="3.5" y="4.5" width="14" height="14" rx="2.5"/><path d="m3.5 15 4-4 4 4 2-2 4 4M19 2.5v6M16 5.5h6"/>',
		check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
		link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3A4 4 0 0 0 13 5.3l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>',
		sort: '<path d="M7 4v16M3.5 7.5 7 4l3.5 3.5M17 20V4M13.5 16.5 17 20l3.5-3.5"/>',
		gift: '<rect x="3.5" y="8.5" width="17" height="4" rx="1"/><path d="M5 12.5v8h14v-8M12 8.5v12M12 8.5C10 4 6.5 5 7.5 7.5s4.5 1 4.5 1Zm0 0c2-4.5 5.5-3.5 4.5-1S12 8.5 12 8.5Z"/>',
		apps: '<rect x="4" y="4" width="6.5" height="6.5" rx="1.5"/><rect x="13.5" y="4" width="6.5" height="6.5" rx="1.5"/><rect x="4" y="13.5" width="6.5" height="6.5" rx="1.5"/><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.5"/>',
	}
	const ic = name => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${PATHS[name]}</svg>`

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
			caption: 'Each forum post is one trip. Everyone has a forum of their own, and a shared one holds trips you take together.',
			time: [10, 12],
			steps: [
				{ view: 'forum' },
				{ press: 'new' },
				{ view: 'compose' },
				{ fill: 'title', text: TRIP },
				{ fill: 'body', text: 'Jonas and me, 13–14 March. Dinner is booked on the 13th at 20:00.' },
				{ tag: 'Weekend Trip' },
				{ press: 'post' },
				{ view: 'thread' },
				{ say: 'concierge', text: 'Saved to the trip: Lisbon, 13–14 March, the two of you, dinner booked on the 13th at 20:00. Shall I plan both days, or start with getting in from the airport?' },
				{ say: 'maya', text: 'Plan both days, please. At most 8 km of walking a day.' },
				{ say: 'concierge', text: 'Planning both days now. It takes a few minutes, and I\'ll post the plan here.' },
				{ divider: 'A few minutes later', minutes: 5 },
				{ say: 'concierge', text: '**Saturday 13 March**\n- 10:00 Alfama and the Santa Luzia viewpoint\n- 13:00 Lunch near Rossio\n- 15:00 National Tile Museum\n- 20:00 Dinner, your booked table\n**Sunday 14 March**\n- 09:30 Tram 28 up to Estrela\n- 13:00 Lunch in Campo de Ourique\n- 18:30 Sunset at São Pedro de Alcântara\nCode checked it: every stop is open at its time, walking is 6.8 and 5.9 km, about €340 for two.' },
			],
		},
		together: {
			after: 'post',
			caption: 'Everyone on the trip can write in its post. The concierge knows who said what, and answers both questions in one reply.',
			time: [10, 31],
			steps: [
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
		const where = figure.querySelector('.dc-where')
		const rail = figure.querySelector('.dc-rail')
		const side = figure.querySelector('.dc-side-top')
		const head = figure.querySelector('.dc-head')
		const stage = figure.querySelector('.dc-stage')
		const compose = figure.querySelector('.dc-compose')
		const field = figure.querySelector('.dc-field')
		const typing = figure.querySelector('.dc-typing')

		figure.querySelector('.dc-user-icons').innerHTML = ic('mic') + ic('headset') + ic('gear')

		class Stopped extends Error {}
		let run = 0
		let paused = false
		let offscreen = true
		let started = false

		const escape = text => text.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c])
		const avatar = person => person.bot
			? '<span class="dc-av bot"><span class="mark-dot"></span></span>'
			: `<span class="dc-av" style="--av:${person.avatar}">${person.initial}</span>`
		const badge = (person, op) => person.bot
			? '<span class="dc-badge">APP</span>'
			: op ? '<span class="dc-badge op">OP</span>' : ''

		// Discord's Markdown, just the parts the script uses: **bold**, "- " lists and @mentions.
		function markdown(text) {
			const inline = line => escape(line)
				.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
				.replace(/@(Maya|Jonas)\b/g, '<span class="dc-mention">@$1</span>')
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
				for (const step of CHAPTERS[name].steps) {
					const person = PEOPLE[step.say]
					if (person)
						add(`${person.spoken ?? person.name}: ${plain(step.text)}`)
					else if (step.fill)
						form[step.fill] = step.text
					else if (step.view === 'thread')
						add(`Maya starts a post in the ${FORUM} forum, titled “${form.title}”: ${form.body}`)
					else if (step.divider)
						add(`${step.divider}:`)
					else if (step.react)
						add('Maya and Jonas react with a thumbs up.')
				}
				section.append(title, list)
				out.append(section)
			}
		}

		const CARDS = OLD_POSTS.map(post => `<div class="dc-card"><h4>${post.title}</h4><p><b>${post.who}:</b> ${post.text}</p><div class="dc-card-foot"><span class="dc-heart">❤️</span><span>${ic('bubble')}${post.count}</span><span class="dc-ago">· ${post.ago}</span></div></div>`).join('')
		const FILTERS = `<div class="dc-filters"><span class="dc-chip dc-sort">${ic('sort')}Sort &amp; view${ic('chev')}</span>${TAGS.map(tag => `<span class="dc-chip">${tag}</span>`).join('')}<span class="dc-chip">All${ic('chev')}</span></div>`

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
				return `14/02/2027, ${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`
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
					where.innerHTML = `${ic('friends')}Direct Messages`
					side.innerHTML = `<div class="dc-side-head"><span class="dc-find">Find or start a conversation</span></div>
						<div class="dc-side-list">
							<div class="dc-row">${ic('friends')}Friends</div>
							<div class="dc-row">${ic('shop')}Shop</div>
							<div class="dc-sep"></div>
							<p class="dc-group">Direct Messages<span class="dc-plus-sm">+</span></p>
							<div class="dc-row on">${avatar(PEOPLE.concierge)}<span>${PEOPLE.concierge.name}</span></div>
							<div class="dc-row">${avatar(PEOPLE.jonas)}<span>Jonas</span></div>
							<div class="dc-row"><span class="dc-av" style="--av:#8e5bd1">B</span><span>Book club<small>4 Members</small></span></div>
						</div>`
					return
				}
				where.innerHTML = `<span class="mark-dot"></span>${SERVER}`
				const threads = [...(state.thread ? [TRIP] : []), ...OLD_POSTS.map(post => post.title)]
				side.innerHTML = `<div class="dc-side-head"><span>${SERVER} ${ic('chev')}</span>${ic('invite')}</div>
					<div class="dc-side-list">
						<div class="dc-row">${ic('calendar')}Events</div>
						<div class="dc-row">${ic('boost')}Server Boosts</div>
						<div class="dc-sep"></div>
						<div class="dc-row"><span class="dc-hash">#</span>general</div>
						<p class="dc-group">trips ${ic('chev')}<span class="dc-plus-sm">+</span></p>
						<div class="dc-row${view === 'thread' ? '' : ' on'}">${ic('forum')}${FORUM}${view === 'thread' ? '' : `<span class="dc-row-tools">${ic('invite')}${ic('gear')}</span>`}</div>
						<div class="dc-threads">${threads.map(title => `<div class="dc-row dc-thread${view === 'thread' && title === TRIP ? ' on' : ''}">${title}</div>`).join('')}</div>
						<div class="dc-row">${ic('forum')}maya</div>
						<div class="dc-row">${ic('forum')}jonas</div>
					</div>`
				if (state.thread && !state.threadShown) {
					state.threadShown = true
					fresh(side.querySelector('.dc-thread'))
				}
			}

			function drawHead() {
				const view = state.view
				const search = `<span class="dc-head-search"><span>Search ${view === 'dm' ? PEOPLE.concierge.name : SERVER}</span>${ic('search')}</span>`
				if (view === 'dm')
					head.innerHTML = `${avatar(PEOPLE.concierge)}<span>${PEOPLE.concierge.name}</span><span class="dc-head-tools">${ic('pin')}${ic('people')}${search}</span>`
				else if (view === 'thread')
					head.innerHTML = `${ic('forum')}<span class="dc-crumb">${FORUM}</span>${ic('right')}<span>${TRIP}</span><span class="dc-head-tools">${ic('bell')}${ic('pin')}${ic('people')}${search}</span>`
				else
					head.innerHTML = `${ic('forum')}<span>${FORUM}</span><span class="dc-head-tools">${ic('info')}${ic('people')}${search}</span>`
			}

			function view(name) {
				state.view = name
				state.last = null
				drawSide()
				drawHead()
				compose.hidden = name === 'forum' || name === 'compose'
				field.dataset.placeholder = name === 'dm' ? `Message @${PEOPLE.concierge.name}` : `Send a message in "${TRIP}"`
				figure.querySelector('.dc-input-icons').innerHTML = name === 'dm' ? ic('smile') + ic('apps') : ic('gift') + ic('smile') + ic('apps')
				log = null
				if (name === 'forum') {
					stage.innerHTML = `<div class="dc-forum"><div class="dc-forum-bar"><span>${ic('search')}Search or create a post…</span><span class="dc-new" data-press="new">${ic('bubble')}New Post</span></div>${FILTERS}${CARDS}</div>`
				}
				else if (name === 'compose') {
					stage.innerHTML = `<div class="dc-forum"><div class="dc-form">
						<span class="dc-x">${ic('x')}</span>
						<div class="dc-box title" data-fill="title" data-placeholder="Post title"></div>
						<span class="dc-image">${ic('image')}</span>
						<span></span>
						<div class="dc-box body" data-fill="body" data-placeholder="Enter a message"></div>
						<div class="dc-tags">${ic('tag')}${TAGS.map(tag => `<span class="dc-tag" data-tag="${tag}">${tag}</span>`).join('')}</div>
						<div class="dc-form-foot">${ic('smile')}<span class="dc-new" data-press="post">${ic('bubble')}Post</span></div>
					</div>${FILTERS}${CARDS}</div>`
				}
				else {
					stage.innerHTML = '<div class="dc-log"></div>'
					log = stage.querySelector('.dc-log')
					if (name === 'thread') {
						state.thread = true
						drawSide()
						const top = document.createElement('div')
						top.className = 'dc-post-top'
						top.innerHTML = `${ic('bubble')}<h4>${escape(state.form.title)}</h4>`
						log.append(top)
						const day = document.createElement('div')
						day.className = 'dc-divider'
						day.textContent = '14 February 2027'
						log.append(day)
						post(ME, state.form.body, { quiet: true })
						const bar = document.createElement('div')
						bar.className = 'dc-postbar'
						bar.innerHTML = `<span class="dc-pill">❤️</span><span class="dc-pill">${ic('smile')}React to Post</span><span class="dc-pill">${ic('check')}Following</span>`
						log.append(bar)
						state.last = null
					}
				}
			}

			function post(author, text, { quiet } = {}) {
				const person = PEOPLE[author]
				const cont = state.last === author
				const node = document.createElement('div')
				const mentioned = new RegExp(`@${PEOPLE[ME].name}\\b`).test(text)
				node.className = `dc-msg${cont ? ' cont' : ''}${mentioned ? ' mentioned' : ''}`
				node.innerHTML = `${avatar(person)}<div class="dc-body"><div class="dc-meta"><span class="dc-name">${person.name}${badge(person, state.view === 'thread' && author === ME)}</span><time>${time()}</time></div><div class="dc-text">${markdown(text)}</div></div>`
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
				if (item.view) {
					view(item.view)
				}
				else if (item.say) {
					await say(item.say, item.text)
				}
				else if (item.press) {
					await press(item.press)
				}
				else if (item.fill) {
					state.form[item.fill] = item.text
					await typeInto(stage.querySelector(`[data-fill="${item.fill}"]`), item.text)
				}
				else if (item.tag) {
					stage.querySelector(`[data-tag="${item.tag}"]`).classList.add('on')
					await wait(300)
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
			typing.classList.remove('on')
			field.textContent = ''
			field.classList.remove('live')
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
