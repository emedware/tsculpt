import {
	assert,
	type AMesh,
	type Decimal,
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

// Ordinary model: returns a lazy Computed chain without calling compute();
// implicit resolution emits helper, automatic and info findings after an await.
export default function deferred({ Width = 10 as Decimal<4, 20> } = {}) {
	const seed = box({ radius: v3(Width / 2, 5, 3), center: v3(0, 0, 3) })
	const stage = lift(async (mesh: AMesh) => {
		await Promise.resolve()
		assert(false).error`deferred helper width=${Width} maxEdge=${generation.maxEdgeLength}`
		conflict.setConstraintValue('shaft diameter', 14)
		conflict.solve()
		info`deferred segment width=${Width} maxEdge=${generation.maxEdgeLength}`
		return mesh
	})(seed)
	return lift((mesh: AMesh) => mesh)(stage)
}

// Deferred rejection with an outstanding framework computation branch.
export function deferredReject({ Span = 12 as Decimal<4, 20> } = {}) {
	const pendingSeed = box({ radius: v3(1, 1, 1) })
	const pending = lift(async (mesh: AMesh) => {
		await new Promise((resolve) => setTimeout(resolve, 20))
		const effectiveGrain = await withGlobals(async () => generation.grain, { grain: 0.1 })
		assert(false)
			.error`pending framework branch width=${Span} maxEdge=${generation.maxEdgeLength} grain=${effectiveGrain}`
		return mesh
	})(pendingSeed).compute()
	void pending

	const failingSeed = box({ radius: v3(Span / 2, 5, 3) })
	return lift(async (_mesh: AMesh) => {
		await Promise.resolve()
		assert(false).error`deferred failure width=${Span}`
		throw new Error('deferred diagnostics failure')
	})(failingSeed)
}
