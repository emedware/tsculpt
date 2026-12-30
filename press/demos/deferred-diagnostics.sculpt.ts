import {
	type AMesh,
	type Decimal,
	assert,
	box,
	createConstraintSystem,
	generation,
	info,
	lift,
	v3,
	withGlobals,
} from 'tsculpt'

const conflict = createConstraintSystem({
	variables: { radius: 5 },
	constraints: [
		{ name: 'shaft diameter', kind: 'linear', terms: { radius: 2 }, value: 10 },
		{ name: 'shaft radius', kind: 'dimension', variable: 'radius', value: 5 },
	],
})
conflict.solve()

// Returns a lazy Computed chain without explicit resolution; implicit
// resolution reports helper, automatic and info findings after suspending and
// still returns geometry. Width 4 is a clean evaluation.
export default function deferredDiagnosticsDemo({
	Width = 10 as Decimal<4, 20>,
} = {}) {
	const seed = box({ radius: v3(Width / 2, 6, 3) })
	const stage = lift(async (mesh: AMesh) => {
		await Promise.resolve()
		if (Width >= 8) {
			assert(
				false,
				`press deferred helper width=${Width} maxEdge=${generation.maxEdgeLength}`
			)
			conflict.setConstraintValue('shaft diameter', 16)
			conflict.solve()
			info(`press deferred info width=${Width} maxEdge=${generation.maxEdgeLength}`)
			const pending = lift(async (pendingMesh: AMesh) => {
				await new Promise((resolve) => setTimeout(resolve, 20))
				const effectiveGrain = await withGlobals(async () => generation.grain, {
					grain: 0.1,
				})
				assert(
					false,
					`press pending branch maxEdge=${generation.maxEdgeLength} grain=${effectiveGrain}`
				)
				return pendingMesh
			})(box({ radius: v3(1, 1, 1) })).compute()
			void pending
		}
		return mesh
	})(seed)
	return lift((mesh: AMesh) => mesh)(stage)
}
