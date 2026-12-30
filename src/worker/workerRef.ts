export type GenericGetter<Output> = (path: string, ...args: any[]) => Output | Promise<Output>

/** Wrap a result with buffers to transfer (zero-copy) instead of structured-clone. */
import { errorDiagnostics, errorNotes } from '@tsculpt/diagnostics'
export interface TransferableResult<T> {
	__transferable: true
	value: T
	transfer: Transferable[]
}

export function transferResult<T>(value: T, transfer: Transferable[]): TransferableResult<T> {
	return { __transferable: true, value, transfer }
}

function isTransferableResult(value: unknown): value is TransferableResult<unknown> {
	return (
		typeof value === 'object' &&
		value !== null &&
		(value as TransferableResult<unknown>).__transferable === true &&
		Array.isArray((value as TransferableResult<unknown>).transfer)
	)
}

type Awaited<T> = T extends Promise<infer U> ? Awaited<U> | Promise<U> : T
type AwaitedFunctions<APIs> = {
	[K in keyof APIs]: APIs[K] extends (...args: any[]) => infer R
		? (...args: any[]) => Awaited<R>
		: APIs[K]
}

/**
 * Expose a worker function to the worker context.
 * @param self - The worker instance.
 * @param works - The worker functions to expose.
 * @returns The worker instance.
 * Should be called after setting `self.onmessage` to the original function.
 */
export default function expose<
	Works extends Record<string, (...args: any[]) => any> = Record<string, (...args: any[]) => any>,
>(works: AwaitedFunctions<Works> | ((path: string, ...args: any[]) => any)) {
	const { onmessage } = self
	self.onmessage = async (event: MessageEvent) => {
		const { requestId, type, args } = event.data

		if (!requestId || !type) return onmessage?.call(self, event)
		let work: () => any = () => undefined
		if (typeof works === 'function') work = () => works(type, args)
		else {
			const worker = works[type]
			if (!worker) return onmessage?.call(self, event)
			work = () => worker(...args)
		}

		try {
			const raw = await work()
			if (isTransferableResult(raw)) {
				// Transfer listed buffers (detaching only those worker-owned copies).
				;(self.postMessage as (m: any, t?: Transferable[]) => void)(
					{ requestId, result: raw.value },
					raw.transfer
				)
			} else {
				self.postMessage({
					requestId,
					result: raw,
				})
			}
		} catch (error) {
			console.error(`[worker] ${type}:`, error)
			const msg = error instanceof Error ? `${error.message}\n${error.stack || ''}` : String(error)
			const diagnostics = errorDiagnostics(error)
			const notes = errorNotes(error)
			self.postMessage({
				requestId,
				error: msg,
				...(diagnostics.length > 0 ? { diagnostics } : {}),
				...(notes.length > 0 ? { notes } : {}),
			})
		}
	}
}
