import { afterEach, describe, expect, it, vi } from 'vitest'
import { WorkerCancelledError, WorkerManager, isWorkerCancelledError } from './worker-manager'

class FakeWorker {
	onmessage: ((event: any) => void) | null = null
	onerror: ((event: any) => void) | null = null
	posted: any[] = []
	terminated = false
	listeners = new Set<(event: any) => void>()
	postMessage(msg: any) {
		this.posted.push(msg)
	}
	terminate() {
		this.terminated = true
	}
	addEventListener(_type: string, fn: any) {
		this.listeners.add(fn)
	}
	removeEventListener(_type: string, fn: any) {
		this.listeners.delete(fn)
	}
	reply(requestId: string, result: any) {
		this.onmessage?.({ data: { requestId, result } })
		for (const l of this.listeners) l({ data: { requestId, result } })
	}
	replyError(requestId: string, error: string, diagnostics?: unknown[]) {
		this.onmessage?.({ data: { requestId, error, diagnostics } })
	}
}

function setup(options?: { requestTimeout?: number }) {
	const workers: FakeWorker[] = []
	const factory = () => {
		const w = new FakeWorker()
		workers.push(w)
		return w as unknown as Worker
	}
	const manager = new WorkerManager<any>(factory, options)
	return { manager, workers, factory }
}

afterEach(() => {
	vi.useRealTimers()
})

describe('WorkerManager factory / timeout / restart', () => {
	it('default timeout is finite 120,000 ms', () => {
		const { manager } = setup()
		expect(manager.requestTimeout).toBe(120_000)
	})

	it('times out with request type and configured ms in message, replaces worker, ignores late response', async () => {
		vi.useFakeTimers()
		const { manager, workers } = setup({ requestTimeout: 5000 })
		const p = manager.call.render('m', 'e', {}, {})
		const assertion = expect(p).rejects.toThrowError(/render.*timed out after 5000ms/)
		vi.advanceTimersByTime(5000)
		await assertion
		expect(workers).toHaveLength(2)
		expect(workers[0].terminated).toBe(true)

		// Late response from old worker is ignored (no unhandled resolve).
		workers[0]!.reply(workers[0]!.posted[0].requestId, 'stale')

		// Next request goes to the new worker and succeeds.
		const p2 = manager.call.render('m', 'e', {}, {})
		const w2 = workers[1]!
		w2.reply(w2.posted[0].requestId, 'fresh')
		await expect(p2).resolves.toBe('fresh')
	})

	it('configured timeout value is used for scheduling', async () => {
		vi.useFakeTimers()
		const { manager, workers } = setup({ requestTimeout: 1234 })
		const p = manager.call.analyzePack({})
		const assertion = expect(p).rejects.toThrowError(/analyzePack.*1234ms/)
		vi.advanceTimersByTime(1233)
		// not yet replaced
		expect(workers).toHaveLength(1)
		vi.advanceTimersByTime(1)
		await assertion
		expect(workers).toHaveLength(2)
	})

	it('restart rejects pending with cancelled error, terminates and replaces worker, ignores late responses', async () => {
		const { manager, workers } = setup({ requestTimeout: 60_000 })
		const p = manager.call.render()
		const assertion = expect(p).rejects.toSatisfy((e: unknown) => isWorkerCancelledError(e))
		manager.restart(new WorkerCancelledError('Preview render cancelled', 'render'))
		await assertion
		expect(workers[0]!.terminated).toBe(true)
		expect(workers).toHaveLength(2)
		workers[0]!.reply(workers[0]!.posted[0].requestId, 'stale')

		const p2 = manager.call.render()
		workers[1]!.reply(workers[1]!.posted[0].requestId, 'ok')
		await expect(p2).resolves.toBe('ok')
	})

	it('attaches diagnostics from a rejected worker response to the rejected error', async () => {
		const { manager, workers } = setup({ requestTimeout: 60_000 })
		const p = manager.call.render('m', 'e', {}, {})
		const diagnostics = [
			{ severity: 'error', code: 'model-assert', source: 'assert', message: 'bad' },
		]
		const errorLog = vi.spyOn(console, 'error').mockImplementation(() => {})
		workers[0]!.replyError(workers[0]!.posted[0].requestId, 'render failed', diagnostics)
		await expect(p).rejects.toMatchObject({
			message: 'render failed',
			diagnostics,
		})
		errorLog.mockRestore()
		expect(workers).toHaveLength(1)
	})

	it('worker-level __worker_error rejects pending, replaces worker, next request succeeds on new worker', async () => {
		const { manager, workers } = setup({ requestTimeout: 60_000 })
		const p = manager.call.render('m', 'e', {}, {})
		const assertion = expect(p).rejects.toThrowError(/Worker crashed.*Mode 4/)
		const w0 = workers[0]!
		w0.onmessage?.({
			data: {
				__worker_error: true,
				context: 'preview-fixture Mode 4',
				message: 'preview-fixture worker crash (Mode 4)',
			},
		})
		await assertion
		expect(w0.terminated).toBe(true)
		expect(workers).toHaveLength(2)
		const p2 = manager.call.render('m', 'e', {}, {})
		workers[1]!.reply(workers[1]!.posted[0].requestId, 'recovered')
		await expect(p2).resolves.toBe('recovered')
		// late response from crashed generation ignored
		w0.reply(w0.posted[0].requestId, 'stale')
	})

	it('render-only restart (cancel) does not reject metadata on a separate manager', async () => {
		// Mirrors source.ts split: render + metadata are distinct WorkerManagers;
		// restarting render must leave a pending metadata request untouched.
		const render = setup({ requestTimeout: 60_000 })
		const meta = setup({ requestTimeout: 60_000 })
		const rp = render.manager.call.render()
		const rAssertion = expect(rp).rejects.toSatisfy((e: unknown) => isWorkerCancelledError(e))
		const mp = meta.manager.call.entries('m')
		render.manager.restart(new WorkerCancelledError('Preview render cancelled', 'render'))
		await rAssertion
		expect(meta.workers[0]!.terminated).toBe(false)
		expect(meta.workers).toHaveLength(1)
		meta.workers[0]!.reply(meta.workers[0]!.posted[0].requestId, { default: {} })
		await expect(mp).resolves.toEqual({ default: {} })
	})

	it('supports passing a worker instance still (back-compat), timeout default finite', async () => {
		const w = new FakeWorker()
		const factory = () => {
			// bare-instance path now requires a factory; supply one
			return w as unknown as Worker
		}
		const manager = new WorkerManager<any>(w as unknown as Worker, { workerFactory: factory })
		expect(manager.requestTimeout).toBe(120_000)
		const p = manager.call.render()
		w.reply(w.posted[0].requestId, 42)
		await expect(p).resolves.toBe(42)
	})

	it('bare Worker instance without a factory fails fast', () => {
		const w = new FakeWorker()
		expect(() => new WorkerManager<any>(w as unknown as Worker)).toThrowError(
			/requires a worker factory/
		)
	})

	it('bare Worker with a factory: timeout recovery replaces worker and next request succeeds', async () => {
		vi.useFakeTimers()
		const workers: FakeWorker[] = []
		const first = new FakeWorker()
		workers.push(first)
		// The constructor uses the bare instance directly; the factory is
		// first invoked on restart, and must produce a fresh worker.
		const manager = new WorkerManager<any>(first as unknown as Worker, {
			requestTimeout: 1000,
			workerFactory: () => {
				const w = new FakeWorker()
				workers.push(w)
				return w as unknown as Worker
			},
		})
		const p = manager.call.render()
		const assertion = expect(p).rejects.toThrowError(/render.*timed out after 1000ms/)
		vi.advanceTimersByTime(1000)
		await assertion
		expect(first.terminated).toBe(true)
		expect(workers.length).toBeGreaterThanOrEqual(2)
		const w2 = workers[1]!
		const p2 = manager.call.render()
		w2.reply(w2.posted[0].requestId, 'recovered')
		await expect(p2).resolves.toBe('recovered')
	})
})
