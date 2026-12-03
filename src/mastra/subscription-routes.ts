import { completeAnthropicLogin, startAnthropicLogin } from '@mastra/code-sdk/auth/providers/anthropic'
import { Agent } from '@mastra/core/agent'
import { registerApiRoute } from '@mastra/core/server'
import { webSearchTool } from '@mastra/core/tools'
import { CLAUDE, claudeModel, subscriptions } from './models'

// Cut short: a provider's error can quote what it was sent.
function failed(error: unknown) {
	return error instanceof Error
		? error.message.slice(0, 300)
		: 'unknown error'
}

/** What a request sent, or nothing usable: `null` and broken JSON count as empty. */
async function body(request: { json: () => Promise<unknown> }): Promise<Record<string, unknown>> {
	const sent = await request.json().catch(() => undefined)
	return typeof sent === 'object' && sent !== null
		? sent as Record<string, unknown>
		: {}
}

/**
 * Sign this deployment in to a Claude Pro/Max subscription, and check that it
 * works. Like every route, these need a member of the Mastra organization.
 * Use them through `scripts/claude-login.mjs`.
 */
export const subscriptionRoutes = [
	registerApiRoute('/subscription/claude', {
		method: 'GET',
		handler: async (c) => {
			const expires = await subscriptions.expiresAt(CLAUDE)
			return c.json({ signedIn: expires !== undefined, accessTokenEnds: expires && new Date(expires).toISOString() })
		},
	}),
	registerApiRoute('/subscription/claude/start', {
		method: 'POST',
		handler: async (c) => {
			try {
				const { url, verifier } = await startAnthropicLogin()
				await subscriptions.savePending(CLAUDE, verifier)
				return c.json({ url })
			}
			catch (error) {
				return c.json({
					status: 'error',
					errorMessage: failed(error),
				})
			}
		},
	}),
	registerApiRoute('/subscription/claude/complete', {
		method: 'POST',
		handler: async (c) => {
			const { code } = await body(c.req)
			if (typeof code !== 'string' || !code.trim())
				return c.json({ status: 'error', errorMessage: 'Send the code Claude showed.' }, 400)
			// A code is good for one exchange, so a failed try needs a new start.
			const verifier = await subscriptions.takePending(CLAUDE)
			if (!verifier)
				return c.json({ status: 'error', errorMessage: 'No sign-in is waiting, or it was started more than ten minutes ago. Start one first.' }, 400)
			let login
			try {
				login = await completeAnthropicLogin(code, verifier)
			}
			catch (error) {
				return c.json({ status: 'error', errorMessage: `Claude did not accept the code. Start again. (${failed(error)})` }, 400)
			}
			try {
				await subscriptions.save(CLAUDE, login)
				return c.json({ status: 'success' })
			}
			catch (error) {
				return c.json({ status: 'error', errorMessage: `The sign-in could not be kept. Start again. (${failed(error)})` })
			}
		},
	}),
	// One small request on the subscription, with or without a web search.
	registerApiRoute('/subscription/claude/check', {
		method: 'POST',
		handler: async (c) => {
			const sent = await body(c.req)
			const model = typeof sent.model === 'string' && /^claude-[\w.-]{1,60}$/.test(sent.model)
				? sent.model
				: 'claude-opus-5-5'
			const search = sent.search === true
			const agent = new Agent({
				id: 'subscription-check',
				name: 'Subscription check',
				instructions: 'Answer in one short sentence.',
				model: claudeModel(model),
				tools: search
					? { web_search: webSearchTool }
					: {},
			})
			try {
				const run = await agent.generate(search
					? 'Search the web: what is the top headline on tagesschau.de right now?'
					: 'Reply with the single word pong.', {
					maxSteps: 3,
					modelSettings: { maxOutputTokens: 300 },
				})
				return c.json({
					status: 'success',
					result: { text: run.text, model: run.response?.modelId, usage: run.usage },
				})
			}
			catch (error) {
				// Not a 502: the platform's proxy swaps the body of one for its own error page.
				return c.json({
					status: 'error',
					errorMessage: failed(error),
				})
			}
		},
	}),
]
