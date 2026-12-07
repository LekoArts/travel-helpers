import type { ToolsInput } from '@mastra/core/agent'
import process from 'node:process'
import { createCodeMode, isProviderTool, webSearchTool } from '@mastra/core/tools'
import { PlatformSandbox } from '@mastra/platform'
import { PlatformCodeModeTransport } from './platform-code-mode-transport'

/**
 * Code Mode needs a Platform sandbox to run in. Without Platform credentials
 * (plain local development) there is nowhere to run a program, so the agents
 * keep only their direct tools.
 */
const token = process.env.MASTRA_PLATFORM_ACCESS_TOKEN || process.env.MASTRA_PLATFORM_SECRET_KEY
export const codeModeAvailable = Boolean(process.env.MASTRA_PROJECT_ID && process.env.MASTRA_ENVIRONMENT_ID && token)

/** One sandbox for the fleet. Constructing it provisions nothing until the first run. */
const sandbox = codeModeAvailable
	? new PlatformSandbox({
			id: 'travel-helpers-code-mode',
			workingDirectory: '/tmp',
			networkIsolation: 'ISOLATED',
			idleTimeoutMinutes: 30,
		})
	: undefined

const transport = new PlatformCodeModeTransport()

/**
 * Adds one `execute_typescript` tool to an agent's tools, so the model can call
 * them from a single program. The program runs in the shared sandbox; every
 * tool call comes back to the host, where the real Mastra tool runs. When Code
 * Mode is unavailable the tools come back unchanged and no instructions are
 * added. Web search is run by the model's provider, not on the host, so a
 * program cannot call it: it stays a direct tool only. Knowledge tools are
 * direct tools already; repeating their schemas here cost every step about
 * 2,000 tokens, so programs do not get them.
 */
export function codeMode(tools: ToolsInput): { tools: ToolsInput, instructions: string } {
	if (!sandbox)
		return { tools, instructions: '' }

	const { tool, instructions } = createCodeMode({
		tools: Object.fromEntries(Object.entries(tools).filter(([, tool]) => tool !== webSearchTool && !isProviderTool(tool))),
		sandbox,
		timeout: 180_000,
		maxCalls: 40,
		maxConcurrentCalls: 6,
		maxResultBytes: 256_000,
		maxLogBytes: 32_000,
		maxLogLines: 100,
	}, transport)

	return {
		tools: { ...tools, [tool.id]: tool },
		instructions: `${instructions}\n\nWeb search is not among the functions a program can call: call web_search directly. Knowledge is not among them either: call the knowledge_ tools directly.`,
	}
}
