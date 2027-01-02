/**
 * The base of the bar stays fixed. Compare the combined deformation with each operation
 * on its own.
 */
import { type Decimal, analyzeGeometry, box, deformSolid, v3 } from 'tsculpt'

const WIDTH = 24
const DEPTH = 12
const HEIGHT = 8

function finishedPart() {
	return box({
		radius: v3(WIDTH / 2, DEPTH / 2, HEIGHT / 2),
		center: v3(0, 0, HEIGHT / 2),
	})
}

function taperWidth(point: { x: number; y: number; z: number }, t: number) {
	return v3(point.x * (1 - 0.25 * t), point.y, point.z)
}

async function runDeformation({
	bendRadius,
	twistDegrees,
	taper,
}: {
	bendRadius?: number
	twistDegrees?: number
	taper?: boolean
}) {
	const part = finishedPart()
	const twistAngle = ((twistDegrees ?? 0) * Math.PI) / 180
	const { mesh, report } = await deformSolid(part, {
		...(bendRadius ? { bendRadius } : {}),
		...(twistAngle ? { twistAngle } : {}),
		...(taper
			? {
					map: (point, context) => taperWidth(point, context.t),
				}
			: {}),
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

/**
 * The bar bends, twists and tapers in one operation. Long edges subdivide before bending
 * to keep the surface smooth.
 */
export default async function deformationDemo({
	/** Bend radius */ bendRadius = 60 as Decimal<20, 200>,
	/** Twist (degrees) */ twistDegrees = 30 as Decimal<0, 180>,
} = {}) {
	return runDeformation({ bendRadius, twistDegrees, taper: true })
}

/** The top follows the bend radius. */
export async function bend({ /** Bend radius */ bendRadius = 60 as Decimal<20, 200> } = {}) {
	return runDeformation({ bendRadius })
}

/** The top rotates by the selected angle. */
export async function twist({ /** Twist (degrees) */ twistDegrees = 30 as Decimal<0, 180> } = {}) {
	return runDeformation({ twistDegrees })
}

/** The bar narrows as the distance from its base increases. */
export async function custom() {
	return runDeformation({ taper: true })
}
