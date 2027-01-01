import { expect, it, vi } from 'vitest'
import { unpackMesh } from '../client/lib/pack'
import { defaultGlobals } from '../core/globals'

vi.mock('virtual:sculpt-modules', () => ({
	modules: {
		'/shared-printing-context-function-calibration.sculpt.ts': async () =>
			await import('./shared-printing-context-function-calibration.sculpt'),
	},
}))

it('refreshes calibration and constant compensated geometry across worker renders', async () => {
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
		const render = async (material: string, entry = 'default', shrinkage?: number) => {
			const requestId = `worker-${posted.length}`
			await fakeSelf.onmessage({
				data: {
					requestId,
					type: 'render',
					args: [
						'/shared-printing-context-function-calibration',
						entry,
						{ ...defaultGlobals },
						{
							'lib:tsculpt/manufacturing:Printer': 'bambu-a1',
							'lib:tsculpt/manufacturing:Material': material,
							...(shrinkage === undefined
								? {}
								: {
										'lib:tsculpt/manufacturing:Compensation enabled': true,
										'lib:tsculpt/manufacturing:XY shrinkage': shrinkage,
									}),
						},
					],
				},
			})
			const response = posted.find((entry) => entry.message?.requestId === requestId)
			if (!response) throw new Error(`viewer worker did not answer ${requestId}`)
			if (response.message.error) throw new Error(response.message.error)
			const mesh = unpackMesh(response.message.result)
			const stats = mesh.analyze()
			expect(stats.isWatertight).toBe(true)
			expect(stats.isManifold).toBe(true)
			return mesh
		}
		const plaVolume = (await render('pla')).analyze().signedVolume
		const petgVolume = (await render('petg')).analyze().signedVolume
		// A function export invoked outside the context would miss the PETG
		// record (or fall back to PLA), yielding identical volumes.
		expect(petgVolume).toBeGreaterThan(plaVolume)

		// Same constant graph and generation globals; only printing inputs change.
		for (const shrinkage of [0.01, 0.05, undefined, 0.01]) {
			const bounds = (await render('pla', 'compensated', shrinkage)).bbox()
			expect(bounds.max[0]! - bounds.min[0]!).toBeCloseTo(20 / (1 - (shrinkage ?? 0)), 4)
		}
	} finally {
		;(globalThis as { self?: unknown }).self = previousSelf
	}
})
