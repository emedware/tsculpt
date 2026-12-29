import { type Decimal, type Vec3Input, box, draftWalls, v3 } from 'tsculpt'

const WIDTH = 30
const DEPTH = 20
const HEIGHT = 16

async function draftEnclosure(draftDegrees: number, pull: Vec3Input) {
	const body = box({
		radius: v3(WIDTH / 2, DEPTH / 2, HEIGHT / 2),
		center: v3(0, 0, HEIGHT / 2),
	})
	// Name the four vertical enclosure walls once, then draft them about the
	// fixed bottom neutral plane (z = 0) along `pull`.
	const walls = body.select('enclosure walls', {
		kind: 'face',
		predicate: (face) => Math.abs(face.normal[2]) < 0.1,
	})
	const { mesh, report } = await draftWalls(body, {
		selection: walls,
		pull,
		neutral: v3(0, 0, 0),
		angle: (draftDegrees * Math.PI) / 180,
	}).compute()
	console.warn(
		`draft: ${report.walls.length} walls, ${report.verticesMoved} vertices moved, ` +
			`${draftDegrees} deg, volume ${report.volume.toFixed(1)}`
	)
	return mesh
}

// Wall-draft demo (add-wall-draft). Tilt the four selected enclosure walls
// about the bottom neutral plane while its mating dimensions stay fixed.
export default async function wallDraft({
	'Draft (degrees)': draftDegrees = 5 as Decimal<0, 15>,
} = {}) {
	return draftEnclosure(draftDegrees, v3(0, 0, 1))
}

// Reversing the pull axis reverses the wall slope while the neutral plane
// (and its dimensions) stays fixed.
export async function reversed({
	'Draft (degrees)': draftDegrees = 5 as Decimal<0, 15>,
} = {}) {
	return draftEnclosure(draftDegrees, v3(0, 0, -1))
}
