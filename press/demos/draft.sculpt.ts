/**
 * Change the draft angle and compare the two pull directions. The bottom footprint stays
 * fixed.
 */
import { type Decimal, type Vec3Input, box, draftWalls, v3 } from 'tsculpt'

const WIDTH = 30
const DEPTH = 20
const HEIGHT = 16

async function draftEnclosure(draftDegrees: number, pull: Vec3Input) {
	const body = box({
		radius: v3(WIDTH / 2, DEPTH / 2, HEIGHT / 2),
		center: v3(0, 0, HEIGHT / 2),
	})
	const walls = body.select('enclosure walls', {
		kind: 'face',
		predicate: (face) => Math.abs(face.normal[2]) < 0.1,
	})
	const { mesh } = await draftWalls(body, {
		selection: walls,
		pull,
		neutral: v3(0, 0, 0),
		angle: (draftDegrees * Math.PI) / 180,
	}).compute()
	return mesh
}

/** The four enclosure walls pivot about the bottom plane. */
export default async function wallDraft({
	/** Draft (degrees) */ draftDegrees = 5 as Decimal<0, 15>,
} = {}) {
	return draftEnclosure(draftDegrees, v3(0, 0, 1))
}

/** Reversing the pull direction reverses the slope of all four walls. */
export async function reversed({ /** Draft (degrees) */ draftDegrees = 5 as Decimal<0, 15> } = {}) {
	return draftEnclosure(draftDegrees, v3(0, 0, -1))
}
