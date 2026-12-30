import { afterEach, describe, expect, it, vi } from 'vitest'
import expose, { transferResult } from './workerRef'

const originalSelf = (globalThis as any).self

afterEach(() => {
	;(globalThis as any).self = originalSelf
	vi.restoreAllMocks()
})

function installFakeSelf() {
	const posted: Array<{ message: any; transfer?: any[] }> = []
	const fake: any = {
		postMessage(message: any, transfer?: any[]) {
			// Faithfully simulate transfer semantics: listed buffers detach here.
			const result =
				transfer?.length && message.result
					? structuredClone(message.result, { transfer: transfer as Transferable[] })
					: message.result
			posted.push({ message: { ...message, result }, transfer })
		},
	}
	;(globalThis as any).self = fake
	return { fake, posted }
}

describe('workerRef transfer', () => {
	it('posts transferable results with an explicit transfer list and detaches only listed buffers', async () => {
		const { fake, posted } = installFakeSelf()
		const vertices = new Float32Array([1, 2, 3])
		expose({
			async render() {
				return transferResult({ vertices }, [vertices.buffer as Transferable])
			},
		})
		await fake.onmessage({ data: { requestId: 'r1', type: 'render', args: [] } })
		expect(posted).toHaveLength(1)
		expect(posted[0].transfer).toEqual([vertices.buffer])
		expect(posted[0].message.result.vertices).toEqual(new Float32Array([1, 2, 3]))
		expect(vertices.length).toBe(0) // transferred copy detached
	})

	it('posts plain results without a transfer list (backwards compatible)', async () => {
		const { fake, posted } = installFakeSelf()
		expose({
			modules: () => ['a'],
		})
		await fake.onmessage({ data: { requestId: 'r2', type: 'modules', args: [] } })
		expect(posted[0].message.result).toEqual(['a'])
		expect(posted[0].transfer).toBeUndefined()
	})

	it('transports diagnostics attached to failures', async () => {
		const { fake, posted } = installFakeSelf()
		const log = vi.spyOn(console, 'error').mockImplementation(() => {})
		expose({
			async render() {
				const error = new Error('render failed') as Error & { diagnostics?: unknown[] }
				error.diagnostics = [
					{
						severity: 'error',
						code: 'model-assert',
						source: 'assert',
						message: 'failed during render',
					},
				]
				throw error
			},
		})
		await fake.onmessage({ data: { requestId: 'r3', type: 'render', args: [] } })
		expect(posted[0].message.error).toContain('render failed')
		expect(posted[0].message.diagnostics).toEqual([
			{
				severity: 'error',
				code: 'model-assert',
				source: 'assert',
				message: 'failed during render',
			},
		])
		log.mockRestore()
	})
})
