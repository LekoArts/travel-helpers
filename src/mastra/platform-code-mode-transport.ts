import type { CodeModeToolResult, CodeModeTransport } from '@mastra/core/tools'
import type { ProcessHandle, WorkspaceSandbox } from '@mastra/core/workspace'
import { Buffer } from 'node:buffer'
import { randomUUID } from 'node:crypto'
import { stripTypeScriptTypes } from 'node:module'
import { posix } from 'node:path'
import { executeWithContext, resolveCurrentSpan, SpanType } from '@mastra/core/observability'
import { buildProgramModule, buildRunner, createCodeModeLogCollector, FRAME_PREFIX, sanitizeToolId } from '@mastra/core/tools'

/** The largest program the model may send before it reaches the sandbox. */
export const MAX_PROGRAM_BYTES = 128 * 1024

/** Base directory inside the sandbox when the provider does not name one. */
const DEFAULT_WORKING_DIRECTORY = '/tmp'

const MAX_STDERR_BYTES = 4 * 1024
const MAX_STDOUT_BYTES = 256 * 1024
const MAX_FRAME_BYTES = 256 * 1024
const TEARDOWN_TIMEOUT_MS = 5_000

function namedError(message: string, name: string): Error {
	const error = new Error(message)
	error.name = name
	return error
}

function timeoutError(timeout: number): Error {
	return namedError(`Code Mode execution timed out after ${timeout}ms`, 'TimeoutError')
}

function abortError(): Error {
	return namedError('Code Mode execution was aborted', 'AbortError')
}

/** Bound one lifecycle step by the run's deadline and the caller's abort signal. */
function withinDeadline<T>(promise: Promise<T>, deadline: number, abortSignal?: AbortSignal): Promise<T> {
	if (abortSignal?.aborted) {
		// The operation has already started. Observe its rejection so a late failure
		// is not reported as an unhandled rejection.
		promise.catch(() => {})
		return Promise.reject(abortError())
	}
	const left = deadline - Date.now()
	if (left <= 0) {
		promise.catch(() => {})
		return Promise.reject(timeoutError(left))
	}

	return new Promise<T>((resolve, reject) => {
		let settled = false
		let timer: ReturnType<typeof setTimeout> | undefined
		const onAbort = () => finish(() => reject(abortError()))

		function finish(settle: () => void): void {
			if (settled)
				return
			settled = true
			clearTimeout(timer)
			abortSignal?.removeEventListener('abort', onAbort)
			settle()
		}

		timer = setTimeout(() => finish(() => reject(timeoutError(left))), left)
		abortSignal?.addEventListener('abort', onAbort, { once: true })
		promise.then(
			value => finish(() => resolve(value)),
			error => finish(() => reject(error)),
		)
	})
}

/** Let a teardown step finish, but never hold the run forever. */
function settleSoon(promise: Promise<unknown>, timeout: number): Promise<void> {
	return new Promise((resolve) => {
		const timer = setTimeout(resolve, timeout)
		promise.then(
			() => {
				clearTimeout(timer)
				resolve()
			},
			() => {
				clearTimeout(timer)
				resolve()
			},
		)
	})
}

type RunnerFrame
	= | { type: 'rpc', id: number, tool: string, args: unknown }
		| { type: 'log', level: string, message: string }
		| { type: 'done', ok: boolean, result?: unknown, error?: { message: string, name?: string, line?: number } }

function failure(message: string, name: string): CodeModeToolResult {
	return {
		success: false,
		error: { message, name },
	}
}

/** A sandbox that knows its working directory and can start lazily. */
type RunnableSandbox = WorkspaceSandbox & {
	workingDirectory?: string
	ensureRunning?: () => Promise<void>
}

/**
 * Runs Code Mode programs in a WorkspaceSandbox through its file and process
 * APIs, instead of the host temp directory the stdio transport assumes.
 *
 * The sandbox only supplies the execution boundary. Every `external_*` call
 * crosses back to `dispatch`, so the real Mastra tool runs on the host with its
 * validation, caches, quotas, tracing and abort signal. Each call gets a tool
 * span under the run's own span, so a program's calls and the lookups inside
 * them show in the trace as a direct call would.
 */
export class PlatformCodeModeTransport implements CodeModeTransport {
	async run({
		sandbox: workspaceSandbox,
		program,
		toolIds,
		dispatch,
		timeout,
		abortSignal,
		onExternalCall,
		onExternalResult,
		maxLogBytes,
		maxLogLines,
	}: Parameters<CodeModeTransport['run']>[0]): Promise<CodeModeToolResult> {
		if (Buffer.byteLength(program, 'utf8') > MAX_PROGRAM_BYTES)
			return failure(`Code Mode program is larger than ${MAX_PROGRAM_BYTES} bytes`, 'ProgramTooLargeError')
		if (!workspaceSandbox)
			return failure('Code Mode requires a sandbox', 'SandboxFeatureNotSupportedError')
		const sandbox = workspaceSandbox as RunnableSandbox
		if (!sandbox.filesystem)
			return failure('This sandbox has no filesystem, so Code Mode cannot write its program', 'SandboxFeatureNotSupportedError')
		if (!sandbox.processes)
			return failure('This sandbox cannot spawn processes, so Code Mode cannot run its program', 'SandboxFeatureNotSupportedError')

		const filesystem = sandbox.filesystem
		const processes = sandbox.processes
		const dir = posix.join(sandbox.workingDirectory ?? DEFAULT_WORKING_DIRECTORY, `mastra-code-mode-${randomUUID()}`)
		const programName = 'program.mjs'
		const runnerName = 'runner.mjs'

		const externals = toolIds.map(toolId => ({
			toolId,
			externalName: sanitizeToolId(toolId),
		}))
		const allowList = new Set(toolIds)
		const logs = createCodeModeLogCollector({ maxLogBytes, maxLogLines })

		const runSpan = resolveCurrentSpan()
		const deadline = Date.now() + timeout
		if (abortSignal?.aborted)
			return failure('Code Mode execution was aborted', 'AbortError')

		let done: CodeModeToolResult | undefined
		let stdoutBuffer = ''
		let stderr = ''
		let outputOverflow = false
		let writeFailure: Error | undefined
		let handle: ProcessHandle | undefined
		let finished = false
		const pendingResponses: string[] = []
		const pendingOperations = new Set<Promise<unknown>>()
		const release = (pid: string): void => {
			try {
				processes.release(pid)
			}
			catch {
				// The sandbox may already have dropped the handle.
			}
		}
		const track = <T>(operation: Promise<T>): Promise<T> => {
			pendingOperations.add(operation)
			operation.finally(() => pendingOperations.delete(operation)).catch(() => {})
			return operation
		}
		let resolveDone: () => void = () => {}
		const donePromise = new Promise<void>((resolve) => {
			resolveDone = resolve
		})

		function handleFrame(text: string): void {
			if (outputOverflow || writeFailure || finished)
				return
			let frame: RunnerFrame
			try {
				frame = JSON.parse(text) as RunnerFrame
			}
			catch {
				return
			}
			if (frame.type === 'log') {
				logs.push(frame.message)
				return
			}
			if (frame.type === 'done') {
				done = frame.ok
					? {
							success: true,
							result: frame.result,
							logs: logs.logs(),
						}
					: {
							success: false,
							error: frame.error ?? { message: 'Code Mode program failed' },
							logs: logs.logs(),
						}
				resolveDone()
				return
			}
			if (frame.type === 'rpc')
				serveRpc(frame.id, frame.tool, frame.args).catch(() => {})
		}

		async function serveRpc(id: number, tool: string, args: unknown): Promise<void> {
			if (outputOverflow || writeFailure || finished)
				return
			const started = Date.now()
			onExternalCall?.(tool, args)
			if (!allowList.has(tool)) {
				onExternalResult?.(tool, Date.now() - started, new Error('not allowed'))
				await respond(id, false, { message: `Tool "${tool}" is not available in Code Mode`, name: 'NotAllowedError' })
				return
			}
			const span = runSpan?.createChildSpan({
				type: SpanType.TOOL_CALL,
				name: `tool: '${tool}'`,
				entityId: tool,
				entityName: tool,
				input: args,
				attributes: { toolType: 'code-mode' },
			})
			try {
				const result = await executeWithContext({
					span,
					fn: () => dispatch(tool, args),
				})
				span?.end({
					output: result,
					attributes: { success: true },
				})
				onExternalResult?.(tool, Date.now() - started)
				await respond(id, true, result)
			}
			catch (error) {
				span?.error({
					error: error instanceof Error
						? error
						: new Error(String(error)),
					attributes: { success: false },
				})
				onExternalResult?.(tool, Date.now() - started, error)
				await respond(id, false, {
					message: error instanceof Error
						? error.message
						: String(error),
					name: error instanceof Error
						? error.name
						: 'Error',
				})
			}
		}

		async function respond(id: number, ok: boolean, payload: unknown): Promise<void> {
			const line = `${JSON.stringify(ok
				? {
						type: 'rpc-result',
						id,
						ok,
						result: payload,
					}
				: {
						type: 'rpc-result',
						id,
						ok,
						error: payload,
					})}\n`
			// A fast call can answer before spawn() has returned its handle, especially
			// when the provider delivers buffered stdout first.
			if (!handle) {
				pendingResponses.push(line)
				return
			}
			await sendLine(line)
		}

		async function sendLine(line: string): Promise<void> {
			if (!handle || writeFailure)
				return
			try {
				await withinDeadline(handle.sendStdin(line), deadline, abortSignal)
			}
			catch (error) {
				writeFailure = error instanceof Error
					? error
					: new Error(String(error))
				void handle.kill().catch(() => {})
			}
		}

		try {
			if (sandbox.ensureRunning)
				await withinDeadline(sandbox.ensureRunning(), deadline, abortSignal)
			else if (sandbox.start)
				await withinDeadline(Promise.resolve(sandbox.start()), deadline, abortSignal)

			const programSource = stripTypeScriptTypes(
				buildProgramModule(program),
				{ mode: 'transform' } as unknown as Parameters<typeof stripTypeScriptTypes>[1],
			)
			const programPath = posix.join(dir, programName)
			const runnerPath = posix.join(dir, runnerName)
			if (Date.now() >= deadline)
				throw timeoutError(timeout)
			await withinDeadline(track(filesystem.writeFile(programPath, programSource)), deadline, abortSignal)
			if (Date.now() >= deadline)
				throw timeoutError(timeout)
			await withinDeadline(track(filesystem.writeFile(runnerPath, buildRunner({ programModule: programPath, externals }))), deadline, abortSignal)

			const spawned = processes.spawn(`node ${runnerName}`, {
				cwd: dir,
				stdinMode: 'pipe',
				abortSignal,
				onStdout: (chunk) => {
					if (outputOverflow || writeFailure || finished)
						return
					stdoutBuffer += chunk
					let newline = stdoutBuffer.indexOf('\n')
					while (newline >= 0) {
						const line = stdoutBuffer.slice(0, newline)
						stdoutBuffer = stdoutBuffer.slice(newline + 1)
						if (Buffer.byteLength(line, 'utf8') > MAX_FRAME_BYTES) {
							outputOverflow = true
							stdoutBuffer = ''
							void handle?.kill().catch(() => {})
							return
						}
						if (line.startsWith(FRAME_PREFIX))
							handleFrame(line.slice(FRAME_PREFIX.length))
						if (outputOverflow || writeFailure || finished)
							return
						newline = stdoutBuffer.indexOf('\n')
					}
					// An unfinished frame must not grow without bound either.
					if (Buffer.byteLength(stdoutBuffer, 'utf8') > MAX_FRAME_BYTES) {
						outputOverflow = true
						stdoutBuffer = ''
						void handle?.kill().catch(() => {})
					}
				},
				onStderr: (chunk) => {
					if (stderr.length < MAX_STDERR_BYTES)
						stderr += chunk.slice(0, MAX_STDERR_BYTES - stderr.length)
				},
			}).then((spawned) => {
				if (finished || outputOverflow || writeFailure) {
					settleSoon(spawned.kill(), TEARDOWN_TIMEOUT_MS)
						.then(() => release(spawned.pid))
				}
				return spawned
			})
			handle = await withinDeadline(spawned, deadline, abortSignal)

			if (outputOverflow)
				return failure(`Code Mode output was larger than ${MAX_STDOUT_BYTES} bytes`, 'OutputTooLargeError')

			for (const line of pendingResponses.splice(0))
				await sendLine(line)

			const outcome = await raceOutcome({
				done: donePromise,
				exited: handle.wait().then(() => 'exited' as const),
				timeout: Math.max(0, deadline - Date.now()),
				abortSignal,
			})

			if (outcome === 'timeout') {
				await settleSoon(handle.kill(), TEARDOWN_TIMEOUT_MS)
				return failure(`Code Mode execution timed out after ${timeout}ms`, 'TimeoutError')
			}
			if (outcome === 'aborted') {
				await settleSoon(handle.kill(), TEARDOWN_TIMEOUT_MS)
				return failure('Code Mode execution was aborted', 'AbortError')
			}

			if (writeFailure)
				return failure(writeFailure.message, writeFailure.name)

			if (outputOverflow)
				return failure(`Code Mode output was larger than ${MAX_STDOUT_BYTES} bytes`, 'OutputTooLargeError')

			if (!done) {
				return failure(stderr
					? `Program exited without returning a result: ${stderr.trim()}`
					: 'Program exited without returning a result', 'NoResultError')
			}

			return done
		}
		catch (error) {
			return failure(error instanceof Error
				? error.message
				: String(error), error instanceof Error
				? error.name
				: 'CodeModeError')
		}
		finally {
			finished = true
			if (handle) {
				if (!done)
					await settleSoon(handle.kill(), TEARDOWN_TIMEOUT_MS)
				await settleSoon(handle.wait(), TEARDOWN_TIMEOUT_MS)
				release(handle.pid)
			}
			const outstandingWrites = [...pendingOperations]
			if (outstandingWrites.length)
				await settleSoon(Promise.allSettled(outstandingWrites), TEARDOWN_TIMEOUT_MS)
			await settleSoon(filesystem.rmdir(dir, { recursive: true, force: true }), TEARDOWN_TIMEOUT_MS)
			// A timed-out write may land after the first removal. Remove the
			// directory again once every write that was outstanding then has settled.
			if (outstandingWrites.length) {
				void Promise.allSettled(outstandingWrites)
					.then(() => filesystem.rmdir(dir, { recursive: true, force: true }))
					.catch(() => {})
			}
		}
	}
}

function raceOutcome({ done, exited, timeout, abortSignal }: {
	done: Promise<void>
	exited: Promise<'exited'>
	timeout: number
	abortSignal?: AbortSignal
}): Promise<'done' | 'exited' | 'timeout' | 'aborted'> {
	return new Promise((resolve) => {
		let settled = false
		let timer: ReturnType<typeof setTimeout> | undefined
		let onAbort: (() => void) | undefined
		const finish = (outcome: 'done' | 'exited' | 'timeout' | 'aborted') => {
			if (settled)
				return
			settled = true
			clearTimeout(timer)
			if (onAbort)
				abortSignal?.removeEventListener('abort', onAbort)
			resolve(outcome)
		}
		onAbort = () => finish('aborted')
		timer = setTimeout(finish, timeout, 'timeout')
		if (abortSignal?.aborted)
			finish('aborted')
		else
			abortSignal?.addEventListener('abort', onAbort, { once: true })
		done.then(() => finish('done'), () => finish('exited'))
		exited.then(() => finish('exited'), () => finish('exited'))
	})
}
