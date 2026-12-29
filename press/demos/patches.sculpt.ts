import { type Decimal, planarFace, surfacePatch, v3 } from 'tsculpt'

const WIDTH = 20
const DEPTH = 16

function patchBoundaries(lift: number, sag: number, samples = 5) {
	const t = (i: number) => i / (samples - 1)
	const bottom = Array.from({ length: samples }, (_, i) => v3(WIDTH * t(i), 0, 0))
	const right = Array.from({ length: samples }, (_, i) =>
		v3(WIDTH, DEPTH * t(i), lift * t(i) * t(i))
	)
	const top = Array.from({ length: samples }, (_, i) =>
		v3(WIDTH * t(i), DEPTH, lift - sag * Math.sin(Math.PI * t(i)))
	)
	const left = Array.from({ length: samples }, (_, i) => v3(0, DEPTH * t(i), lift * t(i)))
	return { bottom, right, top, left }
}

// Four-boundary surface patch demo (add-surface-patches). The lift raises the
// top corners and the sag dips the top curve; a smooth planar neighbor on the
// bottom edge supplies tangent continuity for the transfinite transition.
export default async function surfacePatchDemo({
	Lift: lift = 4 as Decimal<2, 8>,
	Sag: sag = 1 as Decimal<0, 2>,
} = {}) {
	const boundaries = patchBoundaries(lift, sag)
	const neighbor = planarFace({
		outer: [v3(0, 0, 0), v3(0, -4, 0), v3(WIDTH, -4, 0), v3(WIDTH, 0, 0)],
	})
	const { mesh } = await surfacePatch({
		boundaries,
		tangents: { bottom: { surface: neighbor } },
		tolerance: 1e-6,
		angleTolerance: Math.PI / 180,
	}).compute()
	return mesh
}
