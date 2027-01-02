/** Change **Lid segments** to see how the lid fits a wall with a single matching edge. */
import { type Decimal, type Integer, planarFace, sewSurfaces, v3 } from 'tsculpt'

function lidLoop(size: number, lidSegments: number) {
	const s = size
	const p = (x: number, y: number, z: number) => v3(x, y, z)
	const lid: ReturnType<typeof v3>[] = []
	for (let i = 0; i <= lidSegments; i++) lid.push(p((s * i) / lidSegments, 0, s))
	lid.push(p(s, s, s), p(0, s, s))
	return lid
}

/** Open lid panel showing the subdivided front edge on its own. */
export function lid({
	/** Box size */ size = 20 as Decimal<10, 30>,
	/** Lid segments */ lidSegments = 3 as Integer<1, 6>,
} = {}) {
	return planarFace({ outer: lidLoop(size, lidSegments) })
}

/**
 * The front wall has one long edge. Sewing splits it to match the lid segments and joins
 * all six panels into a box.
 */
export default async function stitchedBox({
	/** Box size */ size = 20 as Decimal<10, 30>,
	/** Lid segments */ lidSegments = 3 as Integer<1, 6>,
} = {}) {
	const s = size
	const p = (x: number, y: number, z: number) => v3(x, y, z)
	const panels = [
		planarFace({ outer: [p(0, 0, 0), p(0, s, 0), p(s, s, 0), p(s, 0, 0)] }),
		planarFace({ outer: lidLoop(s, lidSegments) }),
		planarFace({ outer: [p(0, 0, 0), p(s, 0, 0), p(s, 0, s), p(0, 0, s)] }),
		planarFace({ outer: [p(0, s, 0), p(0, s, s), p(s, s, s), p(s, s, 0)] }),
		planarFace({ outer: [p(s, 0, 0), p(s, s, 0), p(s, s, s), p(s, 0, s)] }),
		planarFace({ outer: [p(0, 0, 0), p(0, 0, s), p(0, s, s), p(0, s, 0)] }),
	]
	const { mesh, report } = await sewSurfaces(panels, { tolerance: 1e-6 }).compute()
	console.warn(
		`sew: ${report.seams.length} seams, ${report.unmatchedEdges} unmatched edges` +
			` (${panels.length} panels, lid segments ${lidSegments})`
	)
	return mesh
}
