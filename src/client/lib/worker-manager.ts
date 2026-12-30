import { cached } from '@tsculpt/ts/decorators'
import { onMounted, onUnmounted, toRaw } from 'vue'

export function recursiveToRaw<T>(obj: T): T {
	if (obj === null || typeof obj !== 'object') return obj
	// Typed arrays / ArrayBuffers (e.g. a MeshPack sent for analysis) must pass
	// through untouched: walking their indices would rebuild them as plain
	// objects. postMessage structured-clones them, preserving the source.
	if (ArrayBuffer.isView(obj) || obj instanceof ArrayBuffer) return obj
	const raw = toRaw(obj)
	if (Array.isArray(raw)) {
		return raw.map((item) => recursiveToRaw(item)) as T
	}
	const result = {} as T
	for (const key in raw) {
		result[key] = recursiveToRaw(raw[key])
	}
	return result
}

export class WorkerCancelledError extends Error {
	readonly requestType?: string
	constructor(message = 'Worker request cancelled', requestType?: string) {
		super(message)
		this.name = 'WorkerCancelledError'
		this.requestType = requestType
	}
}

export function isWorkerCancelledError(error: unknown): boolean {
	return (
		error instanceof WorkerCancelledError ||
		(error instanceof Error && error.name === 'WorkerCancelledError')
	)
}

export const DEFAULT_REQUEST_TIMEOUT_MS = 120_000

export type WorkerFactory = () => Worker

export interface WorkerManagerOptions {
	requestTimeout?: number
	workerFactory?: WorkerFactory
}

interface WorkerRequest {
	requestId: string
	type: string
	args: any[]
}

interface PendingRequest {
	resolve: (value: any) => void
	reject: (reason: any) => void
	timeout: ReturnType<typeof setTimeout> | false
	type: string
}
export class WorkerManager<Works extends Record<string, (...args: any[]) => any>> {
	private worker: Worker | null = null
	private pendingRequests = new Map<string, PendingRequest>()
	private requestIdCounter = 0
	private readonly factory: WorkerFactory | null
	private readonly listeners = new Set<(event: MessageEvent) => void>()
	private terminated = false
	public requestTimeout = DEFAULT_REQUEST_TIMEOUT_MS
	constructor(workerOrFactory: Worker | WorkerFactory, options: WorkerManagerOptions = {}) {
		this.requestTimeout = options.requestTimeout ?? DEFAULT_REQUEST_TIMEOUT_MS
		if (typeof workerOrFactory === 'function') {
			this.factory = options.workerFactory ?? (workerOrFactory as WorkerFactory)
		} else {
			this.factory = options.workerFactory ?? null
		}
		if (!this.factory && typeof workerOrFactory !== 'function' && !options.workerFactory) {
			// Fail fast: without a factory a bare Worker instance can never be
			// replaced after timeout/restart/cancel, so recovery would be
			// broken (every later request would throw "Worker not initialized").
			throw new Error(
				'WorkerManager requires a worker factory (or options.workerFactory) so a timed-out/cancelled worker can be replaced; wrap the worker in a factory instead of passing a bare Worker instance'
			)
		}
		this.worker = this.createWorker(workerOrFactory)
	}

	private createWorker(workerOrFactory?: Worker | WorkerFactory): Worker {
		const worker =
			workerOrFactory && typeof workerOrFactory !== 'function'
				? workerOrFactory
				: (this.factory as WorkerFactory)()
		this.attachWorker(worker)
		return worker
	}

	private attachWorker(worker: Worker) {
		worker.onmessage = (event) => {
			// Ignore late messages from a replaced/terminated worker generation.
			if (this.worker !== worker) return
			if (event.data?.type === 'worker-ready') {
				;(globalThis as any).__tsculptWorkerStarts =
					((globalThis as any).__tsculptWorkerStarts ?? 0) + 1
			}
			if (event.data?.__worker_error) {
				const ctx = event.data.context || 'unknown'
				const msg = event.data.message || event.data.errorMessage || 'no details'
				const stack = event.data.stack || ''
				console.error(`[WorkerManager] Worker error (${ctx}):`, msg, '\n', stack, event.data)
				const err = new Error(`Worker crashed (${ctx}): ${msg}`)
				this.rejectAllPending(err)
				this.restart(err)
				// Don't return - let the normal handler also process other messages
			}

			const { requestId, result, error, diagnostics, notes } = event.data

			// Handle response messages
			if (requestId && (result !== undefined || error !== undefined)) {
				this.handleResponse(requestId, result, error, diagnostics, notes)
				return
			}
		}

		// Handle worker errors
		worker.onerror = (event: ErrorEvent) => {
			if (this.worker !== worker) return
			const details = [
				event.message,
				event.error ? String(event.error) : '',
				event.filename ? `in ${event.filename}` : '',
				event.lineno ? `at line ${event.lineno}` : '',
				event.colno ? `col ${event.colno}` : '',
			]
				.filter(Boolean)
				.join(' ')
			const msg =
				details || 'Unknown worker error (no message, filename, or error object on ErrorEvent)'
			console.error('Worker error:', msg, event)
			const err = new Error(msg)
			this.rejectAllPending(err)
			this.restart(err)
		}
		for (const listener of this.listeners) worker.addEventListener('message', listener)
	}

	private rejectAllPending(error: unknown) {
		for (const [_, pendingRequest] of this.pendingRequests) {
			if (pendingRequest.timeout) clearTimeout(pendingRequest.timeout)
			pendingRequest.reject(error)
		}
		this.pendingRequests.clear()
	}

	/** Terminate the current worker, reject pending requests, and replace it via the factory. */
	public restart(reason?: unknown): void {
		const old = this.worker
		this.worker = null
		if (old) {
			for (const listener of this.listeners)
				old.removeEventListener('message', listener)
				// Detach so late messages from the old generation are ignored / dropped.
			;(old as any).onmessage = null
			;(old as any).onerror = null
			old.terminate()
		}
		if (this.pendingRequests.size > 0) {
			const err = reason ?? new WorkerCancelledError('Worker request cancelled: worker restarted')
			this.rejectAllPending(err)
		}
		this.terminated = false
		this.worker = this.factory ? this.createWorker() : null
	}

	/** Cancel in-flight work by restarting (alias emphasizing intent). */
	public cancelPending(reason?: unknown): void {
		this.restart(reason)
	}

	public listen<U = any>(listener: (event: U) => void): () => void
	public listen<T>(
		guard: (event: MessageEvent) => T | undefined,
		listener: (event: T) => void
	): () => void
	public listen<T>(a: (event: MessageEvent) => T | undefined, b?: (event: T) => void): () => void {
		const guarded = b
			? (event: MessageEvent) => {
					const data = a(event.data)
					if (data !== undefined) b(data)
				}
			: (event: MessageEvent) => a(event.data)
		onMounted(() => {
			this.listeners.add(guarded)
			this.worker?.addEventListener('message', guarded)
		})
		const remove = () => {
			this.listeners.delete(guarded)
			this.worker?.removeEventListener('message', guarded)
		}
		onUnmounted(remove)
		// Also register immediately so a worker replaced before mount keeps it;
		// addEventListener outside a component is harmless for real Workers/fakes.
		this.listeners.add(guarded)
		return remove
	}

	private handleResponse(
		requestId: string,
		result?: any,
		error?: string,
		diagnostics?: any[],
		notes?: any[]
	) {
		const pendingRequest = this.pendingRequests.get(requestId)
		if (!pendingRequest) {
			// Late response for a cancelled/timed-out/replaced request: ignore quietly.
			return
		}

		if (pendingRequest.timeout) clearTimeout(pendingRequest.timeout)
		// Resolve or reject the promise
		if (error) {
			console.error(`Worker error for request ${requestId}:`, error)
			const failure = new Error(error) as Error & { diagnostics?: unknown[]; notes?: string[] }
			if (Array.isArray(diagnostics) && diagnostics.length > 0)
				Object.defineProperty(failure, 'diagnostics', {
					value: diagnostics,
					enumerable: false,
					configurable: true,
					writable: true,
				})
			if (Array.isArray(notes) && notes.length > 0)
				Object.defineProperty(failure, 'notes', {
					value: notes,
					enumerable: false,
					configurable: true,
					writable: true,
				})
			pendingRequest.reject(failure)
		} else pendingRequest.resolve(result)

		this.pendingRequests.delete(requestId)
	}

	private generateRequestId(): string {
		return `req_${++this.requestIdCounter}_${Date.now()}`
	}

	public async get<T>(type: string, ...args: any[]): Promise<T> {
		if (!this.worker && this.factory && !this.terminated) {
			this.worker = this.createWorker()
		}
		if (!this.worker) {
			throw new Error('Worker not initialized')
		}
		const worker = this.worker

		const requestId = this.generateRequestId()

		return new Promise((resolve, reject) => {
			// Set up timeout
			const requestTimeout = this.requestTimeout
			const timeout =
				requestTimeout !== Number.POSITIVE_INFINITY &&
				setTimeout(() => {
					if (!this.pendingRequests.has(requestId)) return
					this.pendingRequests.delete(requestId)
					const err = new Error(`Worker request ${type} timed out after ${requestTimeout}ms`)
					reject(err)
					// Replace the stuck worker so subsequent requests proceed.
					// Remaining pending requests on it are rejected by restart.
					if (this.worker === worker) this.restart(err)
				}, requestTimeout)

			// Store the pending request
			this.pendingRequests.set(requestId, { resolve, reject, timeout, type })

			// Send the request
			const request: WorkerRequest = {
				requestId,
				type,
				args: recursiveToRaw(args),
			}

			worker.postMessage(request)
		})
	}

	public sendMessage(message: any) {
		if (this.worker) {
			this.worker.postMessage(message)
		}
	}

	public terminate() {
		this.terminated = true
		const old = this.worker
		this.worker = null
		// Reject all pending requests
		for (const [_, pendingRequest] of this.pendingRequests) {
			if (pendingRequest.timeout) clearTimeout(pendingRequest.timeout)
			pendingRequest.reject(new Error('Worker terminated'))
		}
		this.pendingRequests.clear()

		if (old) {
			for (const listener of this.listeners) old.removeEventListener('message', listener)
			;(old as any).onmessage = null
			;(old as any).onerror = null
			old.terminate()
		}
	}
	@cached
	get call() {
		return new Proxy(
			{},
			{
				get: (_, prop) => {
					return (...args: any[]) => this.get(prop as string, ...args)
				},
			}
		) as Works
	}
}
