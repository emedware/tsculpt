/**
 * Consumer acceptance fixture for composable printable geometry.
 *
 * Every operand is a public computed value chained through box, cylinder,
 * gridArray, translate, union and subtract. The returned expression resolves
 * at the viewer or CLI evaluation boundary without author-side compute calls,
 * casts or execution caches.
 */
import {
	type AMesh,
	type Computable,
	type Computed,
	type Decimal,
	box,
	cylinder,
	intersect,
	subtract,
	union,
	v3,
} from 'tsculpt'

const PITCH = 8
const BODY = { x: 4 * PITCH - 0.2, y: 2 * PITCH - 0.2 }
const WALL = 1.2
const ROOF = 1
const STUD_RADIUS = 2.4
const STUD_HEIGHT = 1.8
const TUBE_OUTER_RADIUS = 6.51 / 2
const TUBE_INNER_RADIUS = 4.26 / 2
const TUBE_HEIGHT = 6
const SEGMENTS = 48

export const COMPOSED_BRICK_HEIGHT = 9.6
export const COMPOSED_PLATE_HEIGHT = 3.2

export interface ComposedBrickOperands {
	readonly body: Computable<AMesh>
	readonly opening: Computable<AMesh>
	readonly studs: Computable<AMesh>
	readonly outerTubes: Computable<AMesh>
	readonly bores: Computable<AMesh>
}

function gridStartX(count: number) {
	return -((count - 1) / 2) * PITCH
}

/** Typed intermediate operands so tests can substitute concrete operands. */
export function composedBrickOperands(height = COMPOSED_BRICK_HEIGHT): ComposedBrickOperands {
	const cavityDepth = height - ROOF
	const tubeLength = Math.min(TUBE_HEIGHT, cavityDepth)
	const body = box({
		radius: v3(BODY.x / 2, BODY.y / 2, height / 2),
		center: v3(0, 0, height / 2),
	})
	const opening = box({
		radius: v3((BODY.x - 2 * WALL) / 2, (BODY.y - 2 * WALL) / 2, (cavityDepth + WALL) / 2),
		center: v3(0, 0, (cavityDepth - WALL) / 2),
	})
	const stud = cylinder({
		radius: STUD_RADIUS,
		height: STUD_HEIGHT + ROOF,
		center: v3(0, 0, height + STUD_HEIGHT / 2 - ROOF / 2),
		segments: SEGMENTS,
	}).translate(v3(gridStartX(4), gridStartX(2), 0))
	const studs = stud.gridArray(v3(4, 2, 1), v3(PITCH, PITCH, 0))
	const outerTube = cylinder({
		radius: TUBE_OUTER_RADIUS,
		height: tubeLength + ROOF,
		center: v3(0, 0, height - (tubeLength + ROOF) / 2),
		segments: SEGMENTS,
	}).translate(v3(gridStartX(3), 0, 0))
	const outerTubes = outerTube.gridArray(v3(3, 1, 1), v3(PITCH, 0, 0))
	const bore = cylinder({
		radius: TUBE_INNER_RADIUS,
		height: tubeLength,
		center: v3(0, 0, cavityDepth - tubeLength / 2),
		segments: SEGMENTS,
	}).translate(v3(gridStartX(3), 0, 0))
	const bores = bore.gridArray(v3(3, 1, 1), v3(PITCH, 0, 0))
	return { body, opening, studs, outerTubes, bores }
}

/** Compose the complete brick/plate expression from typed operands. */
export function composeBrick(
	operands: ComposedBrickOperands = composedBrickOperands()
): Computed<AMesh> {
	const hollow = subtract(operands.body, operands.opening)
	const withFeatures = union(hollow, operands.studs, operands.outerTubes)
	return subtract(withFeatures, operands.bores)
}

export function brick(height = COMPOSED_BRICK_HEIGHT): Computed<AMesh> {
	return composeBrick(composedBrickOperands(height))
}

export function plate(height = COMPOSED_PLATE_HEIGHT): Computed<AMesh> {
	return composeBrick(composedBrickOperands(height))
}

/** Seated preview: the plate sits on the brick at the brick height. */
export function stacked() {
	const lower = brick()
	const upper = plate().translate(v3(0, 0, COMPOSED_BRICK_HEIGHT))
	const overlap = intersect(lower, upper)
	return { lower, upper, overlap }
}

export default function composedBrick({
	/** Height */
	height = COMPOSED_BRICK_HEIGHT as Decimal<1, 20>,
}: { height?: number } = {}) {
	return brick(height)
}
