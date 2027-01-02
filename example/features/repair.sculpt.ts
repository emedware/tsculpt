/** Inspect how mesh repair handles an open boundary and a seam shared by two shells. */
import { type Decimal, MeshBase, repairReportText, v3 } from 'tsculpt'

type Mode = 'Original' | 'Default' | 'Opt-in'

function repair(source: MeshBase, mode: Mode) {
	if (mode === 'Original') return source
	const optIn = mode === 'Opt-in'
	const { repaired, report } = optIn
		? source.repair({
				fillNonPlanarHoles: true,
				separateNonManifoldFans: true,
			})
		: source.repair()
	// Keep the report off stdout when piping a CLI export.
	console.warn(
		mode,
		'non-planar holes filled:',
		report.nonPlanarHolesFilled,
		'edges duplicated:',
		report.edgesDuplicated,
		repairReportText(report)
	)
	return repaired
}

/** Four walls with one raised corner leave a non-planar opening. */
export default function opening({
	/** Rise */ rise = 4 as Decimal<1, 8>,
	/** Mode */ mode = 'Opt-in' as 'Original' | 'Default' | 'Opt-in',
} = {}) {
	const vertices = [
		v3(0, 0, 0),
		v3(20, 0, 0),
		v3(20, 16, 0),
		v3(0, 16, 0),
		v3(0, 0, 12),
		v3(20, 0, 12),
		v3(20, 16, 12 + rise),
		v3(0, 16, 12),
	]
	const faces: [number, number, number][] = [
		[0, 2, 1],
		[0, 3, 2],
	]
	for (let i = 0; i < 4; i++) {
		const j = (i + 1) % 4
		faces.push([i, j, j + 4], [i, j + 4, i + 4])
	}
	return repair(new MeshBase(faces, vertices), mode)
}

/**
 * Two tetrahedra touch along edge 0–1. Explode the separated lower shell for inspection
 * so STL readers cannot weld the coincident seam back together.
 */
export function seam({
	/** Length */ length = 20 as Decimal<12, 30>,
	/** Mode */ mode = 'Opt-in' as 'Original' | 'Default' | 'Opt-in',
} = {}) {
	const source = new MeshBase(
		[
			[0, 2, 1],
			[0, 1, 3],
			[0, 3, 2],
			[1, 2, 3],
			[0, 4, 1],
			[0, 1, 5],
			[0, 5, 4],
			[1, 4, 5],
		],
		[v3(0, 0, 0), v3(length, 0, 0), v3(0, 12, 0), v3(0, 0, 12), v3(0, 0, -12), v3(0, 12, -12)]
	)
	const mesh = repair(source, mode)
	if (mesh.vectors.length === source.vectors.length) return mesh
	const lower = new Set(mesh.faces.filter((face) => face.some((i) => mesh.vectors[i].z < 0)).flat())
	return new MeshBase(
		mesh.faces,
		mesh.vectors.map((p, i) => (lower.has(i) ? p.add(v3(0, 0, -3)) : p))
	)
}
