/**
 * Inspect the edges of each surface to see how the patch preserves the original boundary
 * samples.
 */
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

/**
 * Smooth four-boundary transition. The four non-coplanar curves are joined by
 * transfinite interpolation while one smooth planar neighbor continues the bottom edge
 * tangent plane. Shared boundary samples stay locked.
 */
export default async function surfacePatchDemo({
	/** Lift */ lift = 4 as Decimal<2, 8>,
	/** Sag */ sag = 1 as Decimal<0, 2>,
} = {}) {
	const boundaries = patchBoundaries(lift, sag)
	const neighbor = planarFace({
		outer: [v3(0, 0, 0), v3(0, -4, 0), v3(WIDTH, -4, 0), v3(WIDTH, 0, 0)],
	})
	const { mesh, report } = await surfacePatch({
		boundaries,
		tangents: { bottom: { surface: neighbor } },
		tolerance: 1e-6,
		angleTolerance: Math.PI / 180,
	}).compute()
	const tangentDegrees = (report.tangentError * 180) / Math.PI
	console.warn(
		`patches: smooth 4-boundary, tangent error ${tangentDegrees.toFixed(3)} deg, ` +
			`boundary error ${report.boundaryError.toFixed(6)}, ${report.cornerGaps.length} corner gaps`
	)
	return mesh
}

/**
 * Ruled strip between two paired chains with unequal sample counts (5 vs 3). Both
 * original boundaries stay locked in the shared-station grid without cracks, and the
 * ruled interpolation bridges the stations smoothly.
 */
export async function ruled({
	/** Lift */ lift = 4 as Decimal<2, 8>,
	/** Sag */ sag = 1 as Decimal<0, 2>,
} = {}) {
	const first = Array.from({ length: 5 }, (_, i) => v3(WIDTH * (i / 4), 0, 0))
	const second = [v3(0, DEPTH, lift), v3(WIDTH / 2, DEPTH, lift + sag), v3(WIDTH, DEPTH, lift)]
	const { mesh, report } = await surfacePatch({
		boundaries: [first, second],
		tolerance: 1e-6,
	}).compute()
	console.warn(
		`patches: ruled 5/3 samples, boundary error ${report.boundaryError.toFixed(6)}, ` +
			`${report.cornerGaps.length} corner gaps`
	)
	return mesh
}
