import { expect, test } from '@playwright/test'

test.describe('worker evaluation ownership', () => {
	test('gated render leaves metadata, analysis and parallel branches progressing, then a fresh evaluation is isolated', async ({
		page,
	}) => {
		await page.goto('/')
		const result = await page.evaluate(async () => {
			const source: any = await import(/* @vite-ignore */ '/src/client/lib/source.ts' as string)
			const channel = new BroadcastChannel('tsculpt-worker-gate')
			const messages: any[] = []
			channel.addEventListener('message', (event) => messages.push(event.data))
			const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))
			const waitFor = async (predicate: () => boolean, label: string) => {
				const deadline = Date.now() + 20_000
				while (!predicate()) {
					if (Date.now() > deadline) throw new Error(`timed out waiting for ${label}`)
					await delay(10)
				}
			}
			const withDeadline = <T>(promise: Promise<T>, label: string) =>
				Promise.race([
					promise,
					new Promise<never>((_, reject) =>
						setTimeout(() => reject(new Error(`${label} did not finish while render held`)), 15_000)
					),
				])

			const prepack = await source.render('preview-fixture', 'default', {}, { size: 10, mode: 0 })
			let gatedPromise: Promise<any> | undefined
			try {
				gatedPromise = source.render('worker-gate-fixture', 'default', {})
				await waitFor(
					() => messages.some((entry) => entry.type === 'render-entered'),
					'render-entered'
				)
				// Separate metadata and analysis workers must progress while the
				// render worker evaluation is held open.
				const entries = await withDeadline(source.entries('worker-gate-fixture'), 'metadata')
				const stats = await withDeadline(source.analyzePackRemote(prepack), 'analysis')
				// Parallel model branches using ordinary withGlobals overrides must
				// enter without reacquiring the evaluation turn or globals lock.
				await waitFor(
					() =>
						['a', 'b'].every((label) =>
							messages.some((entry) => entry.type === 'branch' && entry.label === label)
						),
					'parallel branches'
				)
				const branchesBeforeRelease = messages
					.filter((entry) => entry.type === 'branch')
					.map((entry) => entry.label)
				channel.postMessage({ type: 'release' })
				const pack = await gatedPromise
				const freshPack = await source.render('diagnostics-fixture', 'default', {}, { Width: 10 })
				return {
					hasDefaultEntry: typeof (entries as any)?.default === 'object',
					analyzable: (stats as any)?.printability,
					branchesBeforeRelease,
					gatedDiagnostics: pack.diagnostics?.map((entry: any) => entry.message) ?? [],
					freshDiagnostics: freshPack.diagnostics?.map((entry: any) => entry.message) ?? [],
				}
			} finally {
				channel.postMessage({ type: 'release' })
				channel.close()
				if (gatedPromise) await gatedPromise.catch(() => {})
			}
		})

		expect(result.hasDefaultEntry).toBe(true)
		expect(result.analyzable).toBe('printable')
		expect(result.branchesBeforeRelease.sort()).toEqual(['a', 'b'])
		expect(result.gatedDiagnostics).toEqual([
			'worker gate module init finding',
			'worker gate module init override finding',
			'worker gate branch a finding',
			'worker gate branch b finding',
			'worker gate render complete',
		])
		expect(result.freshDiagnostics).toEqual([
			'Width 10 mm is below the 12 mm minimum',
			'Width 10 mm is below the 15 mm recommended value',
			'diagnostics fixture width 10 mm',
		])
	})

	test('collects deferred lazy Computed findings once and drains pending framework branches on rejection', async ({
		page,
	}) => {
		await page.goto('/')
		const result = await page.evaluate(async () => {
			const source: any = await import(/* @vite-ignore */ '/src/client/lib/source.ts' as string)
			const generation = {
				grain: 0.5,
				maxEdgeLength: 0,
				tolerance: 0,
				angleTolerance: 0,
				minEdgeLength: 0,
			}
			const pack = await source.render(
				'deferred-diagnostics-fixture',
				'default',
				{ 'tsculpt/generation': { ...generation, maxEdgeLength: 0.25 } },
				{ Width: 16 }
			)
			const clean = await source.render(
				'diagnostics-fixture',
				'clean',
				{ 'tsculpt/generation': generation },
				{ Width: 10 }
			)
			let rejectError: { message: string; diagnostics: string[] } | null = null
			try {
				await source.render(
					'deferred-diagnostics-fixture',
					'deferredReject',
					{ 'tsculpt/generation': { ...generation, maxEdgeLength: 0.3 } },
					{ Span: 12 }
				)
			} catch (error: any) {
				rejectError = {
					message: error?.message ?? String(error),
					diagnostics: error?.diagnostics?.map((entry: any) => entry.message) ?? [],
				}
			}
			return {
				diagnostics: pack.diagnostics?.map((entry: any) => entry.message) ?? [],
				vertices: pack.vertices?.length ?? 0,
				cleanDiagnostics: clean.diagnostics?.map((entry: any) => entry.message) ?? [],
				rejectError,
			}
		})
		expect(result.vertices).toBeGreaterThan(0)
		expect(result.diagnostics).toEqual([
			'deferred helper width=16 maxEdge=0.25',
			'constraints: conflict (shaft diameter, shaft radius); kept last valid solution',
			'deferred segment width=16 maxEdge=0.25',
		])
		expect(result.cleanDiagnostics).toEqual([])
		expect(result.rejectError?.message).toContain('deferred diagnostics failure')
		expect(result.rejectError?.diagnostics).toEqual([
			'deferred failure width=12',
			'pending framework branch width=12 maxEdge=0.3 grain=0.1',
		])
	})

	test('fails a rejected tracked module initialization and retries independently on a later request', async ({
		page,
	}) => {
		await page.goto('/')
		const result = await page.evaluate(async () => {
			const source: any = await import(/* @vite-ignore */ '/src/client/lib/source.ts' as string)
			let firstError: { message: string; diagnostics: string[] } | null = null
			try {
				await source.render('worker-init-failure-fixture', 'default', {})
			} catch (error: any) {
				firstError = {
					message: error?.message ?? String(error),
					diagnostics: error?.diagnostics?.map((entry: any) => entry.message) ?? [],
				}
			}
			const retried = await source.render('worker-init-failure-fixture', 'default', {})
			return {
				firstError,
				vertices: retried.vertices?.length ?? 0,
				diagnostics: retried.diagnostics?.map((entry: any) => entry.message) ?? [],
			}
		})
		expect(result.firstError?.message).toContain('worker init failure')
		expect(result.firstError?.diagnostics).toEqual(['worker init failure finding'])
		expect(result.vertices).toBeGreaterThan(0)
		expect(result.diagnostics).toEqual([])
	})
})
