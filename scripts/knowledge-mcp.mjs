import { execFile } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
// Minimal client for the Mastra Platform Knowledge MCP (OAuth + Streamable HTTP). No dependencies.
// node scripts/knowledge-mcp.mjs login            -> opens the browser, stores a token in the OS temp dir (0600)
// node scripts/knowledge-mcp.mjs tools            -> lists tools
// node scripts/knowledge-mcp.mjs call <tool> '<json args>'
// node scripts/knowledge-mcp.mjs preview <instanceId>              -> previews docs/architecture/knowledge/scopes.json, stores nothing
// node scripts/knowledge-mcp.mjs apply <instanceId> <previewId>    -> applies that same file; only after the preview was approved
// node scripts/knowledge-mcp.mjs pages <instanceId> [write]        -> shows the pages in docs/architecture/knowledge/pending-pages.json; writes them only with `write`
// node scripts/knowledge-mcp.mjs check <instanceId>                -> explain_access for a scout and the concierge across all areas
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'

const MCP = 'https://platform.mastra.ai/v1/mcp?toolsets=knowledge'
const RESOURCE = 'https://platform.mastra.ai/v1/mcp'
const AS = 'https://auth-kit.mastra.ai'
const TOKEN = join(tmpdir(), 'mastra-knowledge-mcp-token.json')
const PORT = 53682
const REDIRECT = `http://127.0.0.1:${PORT}/callback`
const b64 = b => b.toString('base64url')

async function form(url, body) {
	const res = await fetch(url, {
		method: 'POST',
		headers: { 'content-type': 'application/x-www-form-urlencoded' },
		body: new URLSearchParams(body),
	})
	const json = await res.json()
	if (!res.ok)
		throw new Error(`${url} ${res.status}: ${JSON.stringify(json)}`)
	return json
}

async function login() {
	const reg = await fetch(`${AS}/oauth2/register`, {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify({
			client_name: 'travel-helpers knowledge setup',
			redirect_uris: [REDIRECT],
			grant_types: ['authorization_code', 'refresh_token'],
			response_types: ['code'],
			token_endpoint_auth_method: 'none',
		}),
	})
	const client = await reg.json()
	if (!reg.ok)
		throw new Error(`register ${reg.status}: ${JSON.stringify(client)}`)
	const verifier = b64(randomBytes(32))
	const state = b64(randomBytes(16))
	const url = new URL(`${AS}/oauth2/authorize`)
	url.search = new URLSearchParams({
		response_type: 'code',
		client_id: client.client_id,
		redirect_uri: REDIRECT,
		code_challenge: b64(createHash('sha256').update(verifier).digest()),
		code_challenge_method: 'S256',
		state,
		scope: 'openid profile email offline_access',
		resource: RESOURCE,
	}).toString()
	const code = await new Promise((resolve, reject) => {
		const server = createServer((req, res) => {
			const u = new URL(req.url, REDIRECT)
			if (u.pathname !== '/callback')
				return res.writeHead(404).end()
			res.end('Signed in. You can close this tab.')
			server.close()
			if (u.searchParams.get('state') !== state)
				return reject(new Error('state mismatch'))
			const c = u.searchParams.get('code')
			c
				? resolve(c)
				: reject(new Error(u.searchParams.get('error_description') ?? 'no code'))
		}).listen(PORT, '127.0.0.1', () => {
			console.log('Opening browser for sign-in…')
			execFile('open', [
				url.toString(),
			])
		})
		setTimeout(() => {
			server.close()
			reject(new Error('timed out waiting for sign-in'))
		}, 280_000)
	})
	const tok = await form(`${AS}/oauth2/token`, {
		grant_type: 'authorization_code',
		code,
		redirect_uri: REDIRECT,
		client_id: client.client_id,
		code_verifier: verifier,
		resource: RESOURCE,
	})
	writeFileSync(TOKEN, JSON.stringify({
		client_id: client.client_id,
		...tok,
		at: Date.now(),
	}), { mode: 0o600 })
	console.log('Signed in.')
}

async function token() {
	if (!existsSync(TOKEN))
		throw new Error('Not signed in. Run: node scripts/knowledge-mcp.mjs login')
	let t = JSON.parse(readFileSync(TOKEN, 'utf8'))
	if (t.refresh_token && Date.now() - t.at > ((t.expires_in ?? 300) - 60) * 1000) {
		const n = await form(`${AS}/oauth2/token`, {
			grant_type: 'refresh_token',
			refresh_token: t.refresh_token,
			client_id: t.client_id,
			resource: RESOURCE,
		})
		t = {
			...t,
			...n,
			at: Date.now(),
		}
		writeFileSync(TOKEN, JSON.stringify(t), { mode: 0o600 })
	}
	return t.access_token
}

let id = 0
async function rpc(method, params) {
	const res = await fetch(MCP, {
		method: 'POST',
		headers: {
			'content-type': 'application/json',
			'accept': 'application/json, text/event-stream',
			'authorization': `Bearer ${await token()}`,
			'mcp-protocol-version': '2025-06-18',
		},
		body: JSON.stringify({
			jsonrpc: '2.0',
			id: ++id,
			method,
			params,
		}),
	})
	const text = await res.text()
	if (!res.ok)
		throw new Error(`${method} ${res.status}: ${text.slice(0, 500)}`)
	const body = res.headers.get('content-type')?.includes('event-stream')
		? text.split('\n').filter(l => l.startsWith('data:')).map(l => JSON.parse(l.slice(5))).find(m => m.id === id)
		: JSON.parse(text)
	if (body.error)
		throw new Error(`${method}: ${JSON.stringify(body.error)}`)
	return body.result
}

function print(result) {
	for (const c of result.content ?? []) {
		console.log(c.type === 'text'
			? c.text
			: JSON.stringify(c))
	}
	if (result.isError)
		process.exitCode = 2
}

const [cmd, name, args] = process.argv.slice(2)
if (cmd === 'login') {
	await login()
}
else {
	await rpc('initialize', {
		protocolVersion: '2025-06-18',
		capabilities: {},
		clientInfo: { name: 'travel-helpers-knowledge-setup', version: '0.1.0' },
	})
	if (cmd === 'tools') {
		for (const t of (await rpc('tools/list', {})).tools) {
			console.log(`${t.name}\t${JSON.stringify(t.inputSchema?.properties
				? Object.keys(t.inputSchema.properties)
				: [])}`)
		}
	}
	else if (cmd === 'schema') {
		console.log(JSON.stringify((await rpc('tools/list', {})).tools.find(t => t.name === name), null, 1))
	}
	else if (cmd === 'preview' || cmd === 'apply') {
		const scopes = JSON.parse(readFileSync(new URL('../docs/architecture/knowledge/scopes.json', import.meta.url), 'utf8'))
		if (cmd === 'apply' && !args)
			throw new Error('apply needs the previewId that preview returned')
		print(await rpc('tools/call', {
			name: cmd === 'apply'
				? 'apply_knowledge_config'
				: 'preview_knowledge_config',
			arguments: {
				instanceId: name,
				scopes,
				...(cmd === 'apply'
					? { previewId: args }
					: {}),
			},
		}))
	}
	else if (cmd === 'check') {
		const { organizationId: org } = JSON.parse((await rpc('tools/call', { name: 'whoami', arguments: {} })).content[0].text)
		// Example ids only; explain_access evaluates rules and stores nothing.
		const trip = id => `trip:${org}:${id}`
		const runs = {
			'scout working on the Lisbon trip': [
				`org:${org}`,
				trip('lisbon'),
				'agent:event-scout',
			],
			'concierge working for alice (on the Lisbon trip)': [
				`org:${org}`,
				`org:${org}:edit`,
				trip('lisbon'),
				`${trip('lisbon')}:edit`,
				`private:${org}:alice`,
				'agent:concierge',
			],
		}
		const targets = [
			`org:${org}`,
			`place:${org}:lisbon`,
			trip('lisbon'),
			trip('tokyo'),
			`private:${org}:alice`,
			`private:${org}:bob`,
		]
		for (const [who, principals] of Object.entries(runs)) {
			for (const scope of targets) {
				console.log(`\n## ${who} -> ${scope}`)
				print(await rpc('tools/call', {
					name: 'explain_access',
					arguments: { instanceId: name, principals, scope },
				}))
			}
		}
	}
	else if (cmd === 'pages') {
		const { organizationId: org } = JSON.parse((await rpc('tools/call', { name: 'whoami', arguments: {} })).content[0].text)
		if (typeof org !== 'string' || !org)
			throw new Error('whoami named no organization')
		const pages = JSON.parse(readFileSync(new URL('../docs/architecture/knowledge/pending-pages.json', import.meta.url), 'utf8'))
		async function tree(parentId) {
			const { pages, truncated } = JSON.parse((await rpc('tools/call', {
				name: 'knowledge_tree',
				arguments: {
					instanceId: name,
					limit: 100,
					...(parentId && { parentId }),
				},
			})).content[0].text)
			if (truncated)
				throw new Error('The page tree came back cut short, so a page could be missed and made twice.')
			return pages
		}
		/** The id of the page a ref names, found by walking the tree: its scope, then each key. Undefined when there is none yet. */
		async function findPage(ref) {
			const [address, path] = ref.split('#')
			let at = (await tree()).find(p => p.address === address)
			for (const key of path.split('/').filter(Boolean)) {
				if (!at)
					return undefined
				at = (await tree(at.id)).find(p => p.key === key)
			}
			return at?.id
		}
		for (const entry of pages) {
			const { pageId: listed, ...page } = entry
			const ref = page.ref.replace('$org', org)
			// A page made by an earlier run has no id in the file: look it up, so it is updated and not made twice.
			const pageId = listed ?? await findPage(ref)
			// A page that exists is updated at the version it has now. One without an id is created.
			let expectedVersion
			if (pageId) {
				const read = await rpc('tools/call', {
					name: 'knowledge_read',
					arguments: { instanceId: name, pageId },
				})
				if (read.isError)
					throw new Error(`${ref}: page ${pageId} could not be read`)
				const found = JSON.parse(read.content[0].text).page
				// The id has to be the page the ref names, or its version would guard the wrong page.
				if (found?.id !== pageId || found.key !== ref.split('#')[1].split('/').at(-1) || !Number.isInteger(found.version))
					throw new Error(`${ref}: page ${pageId} is not that page`)
				expectedVersion = found.version
			}
			console.log(`\n## ${ref} (${expectedVersion === undefined
				? 'new'
				: `now at version ${expectedVersion}`}, ${page.body.length} characters)`)
			if (args !== 'write') {
				console.log(page.body)
				continue
			}
			const written = await rpc('tools/call', {
				name: 'write_knowledge_page',
				arguments: {
					instanceId: name,
					...page,
					ref,
					...(expectedVersion !== undefined && { expectedVersion }),
				},
			})
			print(written)
			if (written.isError)
				throw new Error(`${ref} was not written. The pages after it were not tried.`)
		}
	}
	else if (cmd === 'call') {
		print(await rpc('tools/call', {
			name,
			arguments: args
				? JSON.parse(args)
				: {},
		}))
	}
	else {
		console.log('usage: login | tools | schema <tool> | call <tool> [json] | preview <instanceId> | apply <instanceId> <previewId> | check <instanceId>')
	}
}
