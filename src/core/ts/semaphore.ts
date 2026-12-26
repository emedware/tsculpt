import { MaybePromise } from './async'

export class Semaphore {
	private count: number
	private queue: ((...args: any[]) => void)[] = []

	constructor(max = 1) {
		this.count = max
	}

	async acquire() {
		if (this.count > 0) {
			this.count--
			return
		}
		return new Promise((resolve) => this.queue.push(resolve))
	}

	release() {
		const next = this.queue.shift()
		if (next) {
			// Hand the permit directly to the queued caller; another caller must
			// not be able to acquire it in between.
			next()
		} else {
			this.count++
		}
	}
	execute<T>(fn: () => MaybePromise<T>): Promise<T> {
		return this.acquire()
			.then(() => fn())
			.finally(() => this.release())
	}
}
