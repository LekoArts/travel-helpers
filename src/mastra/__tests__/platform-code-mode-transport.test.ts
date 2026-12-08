import type { AnySpan } from '@mastra/core/observability'
import type { SandboxProcessManager, WorkspaceFilesystem, WorkspaceSandbox } from '@mastra/core/workspace'
import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { resolveCurrentSpan } from '@mastra/core/observability'
import { executeWithContext, initContextStorage } from '@mastra/core/observability/context-storage'
import { FRAME_PREFIX } from '@mastra/core/tools'
import { LocalSandbox } from '@mastra/core/workspace'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MAX_PROGRAM_BYTES, PlatformCodeModeTransport } from '../platform-code-mode-transport'

/**
 * A local stand-in for a remote sandbox. Files go to a real directory and
 * processes run through LocalSandbox, so the actual Code Mode runner is
 * exercised without a Platform call.
 */
function testSandbox(root: string, local: LocalSandbox) {
	const filesystem = {
		writeFile: async (path: string, content: string | Uint8Array) => {
			await mkdir(dirname(path), { recursive: true })
			await writeFile(path, content)
		},
		rmdir: async (path: string, options?: { recursive?: boolean, force?: boolean }) => {
			await rm(path, options)
		},
	} as unknown as WorkspaceFilesystem

	return {
		id: 'test-sandbox',
		name: 'test sandbox',
		provider: 'test',
		status: 'running' as const,
		workingDirectory: root,
		filesystem,
		processes: local.processes as unknown as SandboxProcessManager,
		ensureRunning: async () => {},
		start: async () => {},
		stop: async () => {},
		destroy: async () => {},
	} as unknown as WorkspaceSandbox
}

describe('platform code mode transport', () => {
	let root: string
	let local: LocalSandbox

	beforeEach(async () => {
		root = await mkdtemp(join(tmpdir(), 'code-mode-transport-'))
		local = new LocalSandbox({ workingDirectory: root })
		await local.start()
	})

	afterEach(async () => {
		await local.stop().catch(() => {})
		await rm(root, { recursive: true, force: true })
	})

	it('runs a program and bridges every external call back to the host', async () => {
		const calls: string[] = []
		const transport = new PlatformCodeModeTransport()
		const result = await transport.run({
			sandbox: testSandbox(root, local),
			toolIds: ['add'],
			timeout: 10_000,
			program: `
				const [a, b] = await Promise.all([
					external_add({ a: 1, b: 2 }),
					external_add({ a: 3, b: 4 }),
				])
				console.log('summed', a + b)
				return a + b
			`,
			dispatch: async (tool, args) => {
				calls.push(tool)
				const { a, b } = args as { a: number, b: number }
				return a + b
			},
		})

		expect(result.success).toBe(true)
		expect(result.result).toBe(10)
		expect(calls).toEqual(['add', 'add'])
		expect(result.logs).toContain('summed 10')
		expect(await readdir(root)).toEqual([])
	})

	it('gives each external call a tool span under the run, and runs the tool inside it', async () => {
		initContextStorage()
		const spans: Array<{ name: string, input: unknown, output?: unknown, error?: string, inside?: string }> = []
		const runSpan = {
			createChildSpan: ({ name, input }: { name: string, input: unknown }) => {
				const span = { name, input } as (typeof spans)[number]
				spans.push(span)
				return {
					name,
					end: ({ output }: { output: unknown }) => void (span.output = output),
					error: ({ error }: { error: Error }) => void (span.error = error.message),
				}
			},
		} as unknown as AnySpan
		const transport = new PlatformCodeModeTransport()

		const result = await executeWithContext({
			span: runSpan,
			fn: () => transport.run({
				sandbox: testSandbox(root, local),
				toolIds: ['add', 'fail'],
				timeout: 10_000,
				program: `
				const sum = await external_add({ a: 1, b: 2 })
				await external_fail({}).catch(() => {})
				return sum
			`,
				dispatch: async (tool, args) => {
					spans.at(-1)!.inside = (resolveCurrentSpan() as unknown as { name: string } | undefined)?.name
					if (tool === 'fail')
						throw new Error('provider is down')
					const { a, b } = args as { a: number, b: number }
					return a + b
				},
			}),
		})

		expect(result.result).toBe(3)
		expect(spans).toEqual([
			{
				name: 'tool: \'add\'',
				input: { a: 1, b: 2 },
				output: 3,
				inside: 'tool: \'add\'',
			},
			{
				name: 'tool: \'fail\'',
				input: {},
				error: 'provider is down',
				inside: 'tool: \'fail\'',
			},
		])
	})

	it('returns an external tool failure to the program as a thrown error', async () => {
		const transport = new PlatformCodeModeTransport()
		const result = await transport.run({
			sandbox: testSandbox(root, local),
			toolIds: ['add'],
			timeout: 10_000,
			program: `
				try {
					await external_add({ a: 1, b: 2 })
					return 'no error'
				}
				catch (error) {
					return { name: error.name, message: error.message }
				}
			`,
			dispatch: async () => {
				const error = new Error('provider is down')
				error.name = 'ProviderError'
				throw error
			},
		})

		expect(result.success).toBe(true)
		expect(result.result).toEqual({ name: 'ProviderError', message: 'provider is down' })
	})

	it('refuses a tool that is not on the allow-list', async () => {
		const dispatch = vi.fn(async () => 'called')
		const processLines: string[] = []
		let waitResolve: () => void = () => {}
		const wait = new Promise<void>((resolve) => {
			waitResolve = resolve
		})
		let options: { onStdout?: (chunk: string) => void } | undefined
		const handle = {
			pid: 'fake-runner',
			wait: () => wait,
			kill: async () => {
				waitResolve()
				return true
			},
			sendStdin: async (line: string) => {
				processLines.push(line)
				queueMicrotask(() => {
					options?.onStdout?.(`${FRAME_PREFIX}${JSON.stringify({ type: 'done', ok: true, result: 1 })}\n`)
					waitResolve()
				})
			},
		}
		const processes = {
			spawn: vi.fn(async (_command: string, spawnOptions: { onStdout?: (chunk: string) => void }) => {
				options = spawnOptions
				spawnOptions.onStdout?.(`${FRAME_PREFIX}${JSON.stringify({
					type: 'rpc',
					id: 1,
					tool: 'other',
					args: {},
				})}\n`)
				await new Promise(resolve => setTimeout(resolve, 10))
				return handle
			}),
			release: vi.fn(),
		}
		const transport = new PlatformCodeModeTransport()
		const result = await transport.run({
			sandbox: {
				...testSandbox(root, local),
				processes,
			} as unknown as WorkspaceSandbox,
			toolIds: ['add'],
			timeout: 10_000,
			program: 'return 1',
			dispatch,
		})

		expect(result).toMatchObject({ success: true, result: 1 })
		expect(dispatch).not.toHaveBeenCalled()
		expect(JSON.parse(processLines[0]!)).toMatchObject({
			type: 'rpc-result',
			id: 1,
			ok: false,
			error: { name: 'NotAllowedError' },
		})
	})

	it('answers an RPC that arrives before spawn returns its handle', async () => {
		const processLines: string[] = []
		let waitResolve: () => void = () => {}
		const wait = new Promise<void>((resolve) => {
			waitResolve = resolve
		})
		let options: { onStdout?: (chunk: string) => void } | undefined
		const handle = {
			pid: 'fake-runner',
			wait: () => wait,
			kill: async () => {
				waitResolve()
				return true
			},
			sendStdin: async (line: string) => {
				processLines.push(line)
				queueMicrotask(() => {
					options?.onStdout?.(`${FRAME_PREFIX}${JSON.stringify({ type: 'done', ok: true, result: 5 })}\n`)
					waitResolve()
				})
			},
		}
		const processes = {
			spawn: vi.fn(async (_command: string, spawnOptions: { onStdout?: (chunk: string) => void }) => {
				options = spawnOptions
				// The provider may deliver buffered stdout before spawn() resolves.
				spawnOptions.onStdout?.(`${FRAME_PREFIX}${JSON.stringify({
					type: 'rpc',
					id: 1,
					tool: 'add',
					args: { a: 2, b: 3 },
				})}\n`)
				await new Promise(resolve => setTimeout(resolve, 20))
				return handle
			}),
			release: vi.fn(),
		}
		const transport = new PlatformCodeModeTransport()
		const result = await transport.run({
			sandbox: {
				...testSandbox(root, local),
				processes,
			} as unknown as WorkspaceSandbox,
			toolIds: ['add'],
			timeout: 10_000,
			program: 'return await external_add({ a: 2, b: 3 })',
			dispatch: async (_tool, args) => (args as { a: number, b: number }).a + (args as { a: number, b: number }).b,
		})

		expect(result).toMatchObject({ success: true, result: 5 })
		expect(processLines).toHaveLength(1)
		expect(JSON.parse(processLines[0]!)).toMatchObject({
			type: 'rpc-result',
			id: 1,
			ok: true,
			result: 5,
		})
		expect(processes.release).toHaveBeenCalledWith('fake-runner')
	})

	it('times out when writing an early RPC response never settles', async () => {
		let waitResolve: () => void = () => {}
		const wait = new Promise<void>((resolve) => {
			waitResolve = resolve
		})
		const kill = vi.fn(async () => {
			waitResolve()
			return true
		})
		const handle = {
			pid: 'stuck-runner',
			wait: () => wait,
			kill,
			sendStdin: () => new Promise<void>(() => {}),
		}
		const processes = {
			spawn: vi.fn(async (_command: string, spawnOptions: { onStdout?: (chunk: string) => void }) => {
				spawnOptions.onStdout?.(`${FRAME_PREFIX}${JSON.stringify({
					type: 'rpc',
					id: 1,
					tool: 'add',
					args: {},
				})}\n`)
				await new Promise(resolve => setTimeout(resolve, 10))
				return handle
			}),
			release: vi.fn(),
		}
		const transport = new PlatformCodeModeTransport()
		const result = await transport.run({
			sandbox: {
				...testSandbox(root, local),
				processes,
			} as unknown as WorkspaceSandbox,
			toolIds: ['add'],
			timeout: 100,
			program: 'return await external_add({})',
			dispatch: async () => 1,
		})

		expect(result).toMatchObject({
			success: false,
			error: { name: 'TimeoutError' },
		})
		expect(kill).toHaveBeenCalled()
		expect(processes.release).toHaveBeenCalledWith('stuck-runner')
	})

	it('kills a runner that overflows before spawn returns its handle', async () => {
		let waitResolve: () => void = () => {}
		const wait = new Promise<void>((resolve) => {
			waitResolve = resolve
		})
		const kill = vi.fn(async () => {
			waitResolve()
			return true
		})
		const handle = {
			pid: 'overflowed-runner',
			wait: () => wait,
			kill,
			sendStdin: async () => {},
		}
		const processes = {
			spawn: vi.fn(async (_command: string, spawnOptions: { onStdout?: (chunk: string) => void }) => {
				spawnOptions.onStdout?.(`${FRAME_PREFIX}${'x'.repeat(300 * 1024)}\n`)
				return handle
			}),
			release: vi.fn(),
		}
		const transport = new PlatformCodeModeTransport()
		const result = await transport.run({
			sandbox: {
				...testSandbox(root, local),
				processes,
			} as unknown as WorkspaceSandbox,
			toolIds: [],
			timeout: 10_000,
			program: 'return 1',
			dispatch: async () => undefined,
		})

		expect(result).toMatchObject({
			success: false,
			error: { name: 'OutputTooLargeError' },
		})
		expect(kill).toHaveBeenCalled()
		expect(processes.release).toHaveBeenCalledWith('overflowed-runner')
	})

	it('fails a program larger than the cap before starting the sandbox', async () => {
		const ensureRunning = vi.fn(async () => {})
		const transport = new PlatformCodeModeTransport()
		const result = await transport.run({
			sandbox: {
				...testSandbox(root, local),
				ensureRunning,
			} as unknown as WorkspaceSandbox,
			toolIds: [],
			timeout: 1_000,
			program: 'x'.repeat(MAX_PROGRAM_BYTES + 1),
			dispatch: async () => undefined,
		})

		expect(result).toMatchObject({
			success: false,
			error: { name: 'ProgramTooLargeError' },
		})
		expect(ensureRunning).not.toHaveBeenCalled()
	})

	it('fails cleanly when the sandbox has no filesystem or process manager', async () => {
		const transport = new PlatformCodeModeTransport()
		const options = {
			toolIds: [],
			timeout: 1_000,
			program: 'return 1',
			dispatch: async () => undefined,
		}

		await expect(transport.run({ ...options, sandbox: {} as WorkspaceSandbox }))
			.resolves
			.toMatchObject({
				success: false,
				error: { name: 'SandboxFeatureNotSupportedError' },
			})

		await expect(transport.run({
			...options,
			sandbox: {
				...testSandbox(root, local),
				processes: undefined,
			} as unknown as WorkspaceSandbox,
		}))
			.resolves
			.toMatchObject({
				success: false,
				error: { name: 'SandboxFeatureNotSupportedError' },
			})
	})

	it('stops a program whose result would exceed the output cap', async () => {
		const transport = new PlatformCodeModeTransport()
		const result = await transport.run({
			sandbox: testSandbox(root, local),
			toolIds: [],
			timeout: 10_000,
			program: 'return "x".repeat(300 * 1024)',
			dispatch: async () => undefined,
		})

		expect(result).toMatchObject({
			success: false,
			error: { name: 'OutputTooLargeError' },
		})
		expect(await readdir(root)).toEqual([])
	})

	it('bounds sandbox startup by the run timeout', async () => {
		const transport = new PlatformCodeModeTransport()
		const result = await transport.run({
			sandbox: {
				...testSandbox(root, local),
				ensureRunning: () => new Promise(() => {}),
			} as unknown as WorkspaceSandbox,
			toolIds: [],
			timeout: 100,
			program: 'return 1',
			dispatch: async () => undefined,
		})

		expect(result).toMatchObject({
			success: false,
			error: { name: 'TimeoutError' },
		})
	})

	it('removes the directory again after a timed-out write lands', async () => {
		vi.useFakeTimers()
		try {
			let finishWrite: () => void = () => {}
			const lateWrite = new Promise<void>((resolve) => {
				finishWrite = resolve
			})
			let writes = 0
			let removals = 0
			let finishFirstRemoval: () => void = () => {}
			const rmdir = vi.fn(() => {
				removals++
				if (removals === 1) {
					return new Promise<void>((resolve) => {
						finishFirstRemoval = resolve
					})
				}
				return Promise.resolve()
			})
			const writeFile = vi.fn(async () => {
				writes++
				if (writes === 2)
					await lateWrite
			})
			const spawn = vi.fn()
			const transport = new PlatformCodeModeTransport()
			const run = transport.run({
				sandbox: {
					id: 'late-write',
					workingDirectory: root,
					filesystem: { writeFile, rmdir } as unknown as WorkspaceFilesystem,
					processes: {
						spawn,
						release: vi.fn(),
					} as unknown as SandboxProcessManager,
					ensureRunning: async () => {},
				} as unknown as WorkspaceSandbox,
				toolIds: [],
				timeout: 100,
				program: 'return 1',
				dispatch: async () => undefined,
			})

			await vi.advanceTimersByTimeAsync(0)
			await vi.advanceTimersByTimeAsync(5_100)
			expect(spawn).not.toHaveBeenCalled()
			expect(rmdir).toHaveBeenCalledTimes(1)

			// The late write lands while the first removal is still in flight.
			finishWrite()
			await vi.advanceTimersByTimeAsync(0)
			finishFirstRemoval()
			await run
			await vi.advanceTimersByTimeAsync(0)
			expect(rmdir).toHaveBeenCalledTimes(2)
		}
		finally {
			vi.useRealTimers()
		}
	})

	it('kills a program that runs past the timeout', async () => {
		const transport = new PlatformCodeModeTransport()
		const result = await transport.run({
			sandbox: testSandbox(root, local),
			toolIds: [],
			timeout: 100,
			program: 'await new Promise(() => {})',
			dispatch: async () => undefined,
		})

		expect(result).toMatchObject({
			success: false,
			error: { name: 'TimeoutError' },
		})
		expect(await readdir(root)).toEqual([])
	})
})
