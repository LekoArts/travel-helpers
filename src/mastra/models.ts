import type { AgentConfig } from '@mastra/core/agent'
import process from 'node:process'
import { createClient } from '@libsql/client'
import { refreshAnthropicToken } from '@mastra/code-sdk/auth/providers/anthropic'
import { opencodeClaudeMaxProvider } from '@mastra/code-sdk/providers/claude-max'
import { signInDatabase } from '../lib/db'
import { createSecrets } from '../lib/secrets'
import { createSubscriptionStore } from '../lib/subscription'

/** The name the Claude sign-in is kept under. The provider code looks it up by this name. */
export const CLAUDE = 'anthropic'

/** Subscription sign-ins of this deployment: in the project database on Turso, in one file per machine locally. */
export const subscriptions = createSubscriptionStore(createClient(signInDatabase()), refreshAnthropicToken, createSecrets(process.env.SUBSCRIPTION_SECRET_KEY))

const GATEWAY_MODEL = 'mastra/openai/gpt-6.1-sol'
const DEFAULT_MODEL = 'claude-subscription/claude-opus-5-5'
const SUBSCRIPTION = 'claude-subscription/'
/** How hard Claude thinks before it answers. Without a level the model picks its own. The Gateway model is not told one. */
const THINKING = 'medium'

/** A Claude model paid for by the Claude Pro/Max subscription that signed in to this deployment. */
export function claudeModel(modelId: string) {
	const model = opencodeClaudeMaxProvider(modelId, { authStorage: subscriptions, thinkingLevel: THINKING })
	// The model names its provider "anthropic.messages", which Mastra's web search does not recognise.
	if (typeof model !== 'object')
		return model
	return new Proxy(model, {
		get(target, key) {
			if (key === 'provider')
				return 'anthropic'
			const value = Reflect.get(target, key, target)
			return typeof value === 'function'
				? value.bind(target)
				: value
		},
	})
}

/** One model and no fallback, for work that can be skipped when it fails. */
export function modelWithoutFallback(setting: string | undefined) {
	const id = setting || DEFAULT_MODEL
	return id.startsWith(SUBSCRIPTION)
		? claudeModel(id.slice(SUBSCRIPTION.length))
		: id
}

/**
 * The model for an agent, from its environment setting.
 *
 * `claude-subscription/<model>` runs on the Claude subscription and falls back
 * to the Gateway when that fails, for example when nobody signed in or the
 * subscription's limit is used up. Anything else is a Gateway model id.
 */
export function modelFor(setting: string | undefined): AgentConfig['model'] {
	const id = setting || DEFAULT_MODEL
	if (!id.startsWith(SUBSCRIPTION))
		return id
	return [
		{
			model: modelWithoutFallback(id),
			maxRetries: 0,
		},
		{ model: GATEWAY_MODEL, maxRetries: 2 },
	]
}
