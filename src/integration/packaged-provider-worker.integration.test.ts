import { expect, it, vi } from 'vitest'
import { unpackMesh } from '../client/lib/pack'

vi.mock('virtual:sculpt-modules', () => ({
	modules: {
		'/packaged/packaged-box.sculpt.ts': async () =>
			await import('../../example/packaged/packaged-box.sculpt'),
	},
}))

it('viewer worker exposes and resolves packaged provider globals without sculpt re-exports', async () => {
	const posted: Array<{ message: any; transfer?: Transferable[] }> = []
	const previousSelf = (globalThis as { self?: unknown }).self
	const fakeSelf: any = {
		addEventListener() {},
		postMessage(message: unknown, transfer?: Transferable[]) {
			posted.push({ message, transfer })
		},
	}
	;(globalThis as { self?: unknown }).self = fakeSelf
	try {
		await import('../worker/vite.worker')
		const call = async (requestId: string, type: string, args: unknown[]) => {
			await fakeSelf.onmessage({ data: { requestId, type, args } })
			const response = posted.find((entry) => entry.message?.requestId === requestId)
			if (!response) throw new Error(`viewer worker did not answer ${requestId}`)
			if (response.message.error) throw new Error(response.message.error)
			return response.message.result
		}

		const workspace = await call('ws', 'workspace', ['/packaged/packaged-box'])
		expect(workspace.globals['example/packaged-box']).toMatchObject({
			size: { default: 20, type: 'Decimal', args: [5, 30], unit: 'mm' },
		})
		const reachability = workspace.reachability.default.globals
		const sizeKey = JSON.stringify({
			scope: 'global',
			module: 'example/packaged-box',
			path: ['size'],
		})
		expect(reachability[sizeKey]).toBe('active')

		const pack = await call('render', 'render', [
			'/packaged/packaged-box',
			'default',
			{ 'example/packaged-box': { size: 26 } },
			{ wall: 2 },
		])
		const mesh = unpackMesh(pack)
		const bounds = mesh.bbox()
		expect(bounds.max[0]! - bounds.min[0]!).toBeCloseTo(26, 2)
		expect(bounds.max[2]! - bounds.min[2]!).toBeCloseTo(4, 2)
	} finally {
		;(globalThis as { self?: unknown }).self = previousSelf
	}
})
