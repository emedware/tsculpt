import { type Decimal, analyzeGeometry, box, deformSolid, v3 } from 'tsculpt'

const WIDTH = 24
const DEPTH = 12
const HEIGHT = 8

// Solid-deformation demo (add-solid-deformation). Bend, twist and taper a
// finished bar about its base; shared vertices map once, long edges refine
// before the bend and the output stays closed and watertight.
export default async function deformationDemo({
	'Bend radius': bendRadius = 60 as Decimal<20, 200>,
	'Twist (degrees)': twistDegrees = 30 as Decimal<0, 180>,
} = {}) {
	const part = box({
		radius: v3(WIDTH / 2, DEPTH / 2, HEIGHT / 2),
		center: v3(0, 0, HEIGHT / 2),
	})
	const { mesh, report } = await deformSolid(part, {
		bendRadius,
		twistAngle: (twistDegrees * Math.PI) / 180,
		map: (point, context) => v3(point.x * (1 - 0.25 * context.t), point.y, point.z),
	}).compute()
	if (!report.ok || !mesh) throw new Error(`deformation: ${report.message}`)
	const stats = analyzeGeometry(mesh, { diagnostics: 'silent' })
	const seamOpen = stats.boundaryEdges + stats.nonManifoldEdges
	console.warn(
		`deformation: ${report.vertices} vertices, ${report.triangles} triangles, ` +
			`${report.refinedEdges} refined edges, volume ${report.volume.toFixed(1)}, ` +
			`seams ${seamOpen === 0 ? 'closed' : `open (${seamOpen})`}, ` +
			`printability ${stats.printability}`
	)
	return mesh
}
