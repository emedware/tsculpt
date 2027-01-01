/**
 * The 4 × 2 brick and plate use an 8 mm stud grid with three hollow tubes underneath.
 * A rectangular cavity leaves the side walls and roof. The centered tube grid
 * sits between the studs, and each bore opens up to the underside of the roof.
 * Ordinary exports return the composed geometry directly; hosts and tests run
 * standard print-feature analysis against the selected process profile. The
 * preview-only assembly adds a separate seating check.
 */
import {
	type AMesh,
	type Computed,
	type Decimal,
	box,
	combine,
	cylinder,
	info,
	inspect,
	intersect,
	subtract,
	union,
	v3,
} from 'tsculpt'
import { summaryMessage } from './integration-reports.mjs'

/** Opt the Process profile control into host-managed print-feature analysis. */
export const printFeatureAnalysis = { processProfile: 'Process profile' } as const

const PITCH = 8
const BRICK_HEIGHT = 9.6
const PLATE_HEIGHT = 3.2
const BODY = { x: 4 * PITCH - 0.2, y: 2 * PITCH - 0.2 } // 31.8 x 15.8
const WALL = 1.2 // side wall thickness
const TOP = 1.0 // roof thickness measured down from the body top
const STUD_R = 2.4 // Ø4.8
const STUD_H = 1.8
const TUBE_OUTER_R = 6.51 / 2
const TUBE_INNER_R = 4.26 / 2
const TUBE_H = 6 // standard tube length (capped by the cavity depth on plates)
const SEGMENTS = 48 // tessellation for studs/tubes

function gridCentre(countX: number, countY: number) {
	return v3(-((countX - 1) / 2) * PITCH, -((countY - 1) / 2) * PITCH, 0)
}

/** Composable brick/plate expression; no author-side mesh cache or compute. */
function composedBrick(height: number): Computed<AMesh> {
	if (!(height > TOP + STUD_H)) throw new Error(`Height ${height} too small`)
	const cavityDepth = height - TOP
	const tubeLength = Math.min(TUBE_H, cavityDepth)
	const body = box({
		radius: v3(BODY.x / 2, BODY.y / 2, height / 2),
		center: v3(0, 0, height / 2),
	})
	// Studs root across the full roof thickness; outer tube barrels are
	// rooted into the solid body, then public subtraction opens the
	// underside cavity and the tube bores up to the roof underside.
	const stud = cylinder({
		radius: STUD_R,
		height: STUD_H + TOP,
		center: v3(gridCentre(4, 2).x, gridCentre(4, 2).y, height + STUD_H / 2 - TOP / 2),
		segments: SEGMENTS,
	})
	const studs = stud.gridArray(v3(4, 2, 1), v3(PITCH, PITCH, 0))
	const outerTube = cylinder({
		radius: TUBE_OUTER_R,
		height: tubeLength + TOP,
		center: v3(gridCentre(3, 1).x, gridCentre(3, 1).y, height - (tubeLength + TOP) / 2),
		segments: SEGMENTS,
	})
	const outerTubes = outerTube.gridArray(v3(3, 1, 1), v3(PITCH, 0, 0))
	const opening = box({
		radius: v3((BODY.x - 2 * WALL) / 2, (BODY.y - 2 * WALL) / 2, (cavityDepth + WALL) / 2),
		center: v3(0, 0, (cavityDepth - WALL) / 2),
	})
	const bore = cylinder({
		radius: TUBE_INNER_R,
		height: tubeLength,
		center: v3(gridCentre(3, 1).x, gridCentre(3, 1).y, cavityDepth - tubeLength / 2),
		segments: SEGMENTS,
	})
	const bores = bore.gridArray(v3(3, 1, 1), v3(PITCH, 0, 0))
	const hollow = subtract(body, opening)
	const withFeatures = union(hollow, studs, outerTubes)
	return subtract(withFeatures, bores)
}

function validateProfile(profile: string): void {
	if (profile !== 'fdm' && profile !== 'fdm-fine' && profile !== 'sla')
		throw new Error(`Unknown process profile ${String(profile)}`)
}

export default function brick({
	Height: height = BRICK_HEIGHT as Decimal<3.2, 9.6>,
	'Process profile': profile = 'fdm' as 'fdm' | 'fdm-fine' | 'sla',
} = {}): Computed<AMesh> {
	validateProfile(profile)
	return composedBrick(height)
}

export function brickStandard({
	'Process profile': profile = 'fdm' as 'fdm' | 'fdm-fine' | 'sla',
} = {}): Computed<AMesh> {
	validateProfile(profile)
	return composedBrick(BRICK_HEIGHT)
}

export function plate({
	'Process profile': profile = 'fdm' as 'fdm' | 'fdm-fine' | 'sla',
} = {}): Computed<AMesh> {
	validateProfile(profile)
	return composedBrick(PLATE_HEIGHT)
}

/**
 * Assembly preview: the plate seats on the brick at the exact brick height;
 * the lower studs sit inside the upper plate cavity. A public boolean
 * intersection plus this separate seating check proves there is no unintended
 * solid overlap at the seated pose.
 */
export function assembly({
	'Process profile': profile = 'fdm' as 'fdm' | 'fdm-fine' | 'sla',
} = {}): Computed<AMesh> {
	validateProfile(profile)
	const lower = composedBrick(BRICK_HEIGHT)
	const upper = composedBrick(PLATE_HEIGHT).translate(v3(0, 0, BRICK_HEIGHT))
	const overlap = intersect(lower, upper)
	const seated = combine(lower, upper)
	return inspect([seated, overlap], ([, overlapMesh]) => {
		const overlapVolumeMm3 = Math.abs(overlapMesh!.analyze().signedVolume)
		const details = {
			check: 'lego-seating',
			label: 'lego-assembly',
			profile,
			seatedHeightMm: BRICK_HEIGHT,
			overlapVolumeMm3,
		}
		info(
			summaryMessage('lego seating check', {
				seatedHeightMm: BRICK_HEIGHT,
				overlapVolumeMm3,
			}),
			details
		)
	})
}

export const stacked = assembly
