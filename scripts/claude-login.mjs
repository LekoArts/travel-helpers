#!/usr/bin/env node
// Sign a running server in to a Claude Pro/Max subscription, and check it.
//
//   node scripts/claude-login.mjs status
//   node scripts/claude-login.mjs login          opens the link (macOS) or prints it, asks for the code
//   node scripts/claude-login.mjs check [model]  one small request on the subscription
//   node scripts/claude-login.mjs search [model] the same, with a web search
//
// Talks to the deployed server by default. Set TRAVEL_API_URL=http://localhost:4111
// for `pnpm dev`. Needs TRAVEL_API_TOKEN in .local.env (a Mastra API token).

import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import process from 'node:process'
import { createInterface } from 'node:readline/promises'

function fromEnvFile(name) {
	try {
		const line = readFileSync(new URL('../.local.env', import.meta.url), 'utf8').split('\n').find(l => l.startsWith(`${name}=`))
		return line?.slice(name.length + 1).trim().replace(/^["']|["']$/g, '')
	}
	catch {
		return undefined
	}
}

const base = process.env.TRAVEL_API_URL || 'https://travel-helpers.server.mastra.cloud'
const token = process.env.TRAVEL_API_TOKEN || fromEnvFile('TRAVEL_API_TOKEN')

async function call(method, path, body) {
	const response = await fetch(`${base}/subscription/claude${path}`, {
		method,
		headers: { 'authorization': `Bearer ${token}`, 'content-type': 'application/json' },
		body: body && JSON.stringify(body),
	})
	const text = await response.text()
	let json
	try {
		json = JSON.parse(text)
	}
	catch {
		json = {
			status: 'error',
			errorMessage: text.slice(0, 300),
		}
	}
	return { http: response.status, ...json }
}

const [command = 'status', model] = process.argv.slice(2)

if (command === 'status') {
	console.log(await call('GET', ''))
}
else if (command === 'login') {
	const started = await call('POST', '/start')
	if (!started.url) {
		console.error(started)
		process.exit(1)
	}
	console.log(`Open this link, sign in with the Claude account that has the subscription, and approve:\n\n${started.url}\n`)
	// A terminal wraps the long link, and copying it can take the line breaks along. Hand it over whole.
	if (process.platform === 'darwin') {
		spawnSync('open', [started.url])
		spawnSync('pbcopy', { input: started.url })
		console.log('It is open in your browser and on the clipboard.\n')
	}
	const prompt = createInterface({ input: process.stdin, output: process.stdout })
	const code = (await prompt.question('Paste the code Claude shows: ')).trim()
	prompt.close()
	const done = await call('POST', '/complete', { code })
	console.log(done)
	process.exit(done.status === 'success'
		? 0
		: 1)
}
else if (command === 'check' || command === 'search') {
	const result = await call('POST', '/check', { model, search: command === 'search' })
	console.log(JSON.stringify(result, null, 2))
	process.exit(result.status === 'success'
		? 0
		: 1)
}
else {
	console.error('Usage: claude-login.mjs status | login | check [model] | search [model]')
	process.exit(1)
}
