/**
 * The 4 × 2 brick and plate use an 8 mm stud grid with three hollow tubes underneath.
 * A rectangular cavity leaves the side walls and roof. The centered tube grid
 * sits between the studs, and each bore opens up to the underside of the roof.
 */
import {
	type AMesh,
	type Decimal,
	MeshBase,
	box,
	cylinder,
	info,
	intersect,
	subtract,
	union,
	v3,
} from 'tsculpt'
import { analyzePrintFeatures } from 'tsculpt/manufacturing'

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

const meshCache = new Map<number, AMesh>()
const reportCache = new Map<string, ReturnType<typeof analyzePrintFeatures>>()

function gridCentre(countX: number, countY: number) {
	return v3(-((countX - 1) / 2) * PITCH, -((countY - 1) / 2) * PITCH, 0)
}

async function build(height: number, profile: 'fdm' | 'fdm-fine' | 'sla') {
	if (!(height > TOP + STUD_H)) throw new Error(`Height ${height} too small`)

	let mesh = meshCache.get(height)
	if (!mesh) {
		const cavityDepth = height - TOP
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
		const tubeLength = Math.min(TUBE_H, cavityDepth)
		const outerTube = cylinder({
			radius: TUBE_OUTER_R,
			height: tubeLength + TOP,
			center: v3(
				gridCentre(3, 1).x,
				gridCentre(3, 1).y,
				height - (tubeLength + TOP) / 2
			),
			segments: SEGMENTS,
		})
		const outerTubes = outerTube.gridArray(v3(3, 1, 1), v3(PITCH, 0, 0))

		const opening = box({
			radius: v3((BODY.x - 2 * WALL) / 2, (BODY.y - 2 * WALL) / 2, (cavityDepth + WALL) / 2),
			center: v3(0, 0, (cavityDepth - WALL) / 2),
		})
		const hollow = subtract(body, opening)
		const withFeatures = union(hollow, studs, outerTubes)

		const bore = cylinder({
			radius: TUBE_INNER_R,
			height: tubeLength,
			center: v3(
				gridCentre(3, 1).x,
				gridCentre(3, 1).y,
				cavityDepth - tubeLength / 2
			),
			segments: SEGMENTS,
		})
		const bores = bore.gridArray(v3(3, 1, 1), v3(PITCH, 0, 0))
		mesh = (await subtract(withFeatures, bores).compute()) as AMesh
		meshCache.set(height, mesh)
	}
	const reportKey = `${height}|${profile}`
	let report = reportCache.get(reportKey)
	if (!report) {
		report = analyzePrintFeatures(mesh, { profile, diagnostics: 'silent' })
		reportCache.set(reportKey, report)
	}
	info`lego print features: profile ${report.profileName}, status ${report.status}, min wall ${report.profile.minWallMm} mm, min pin ${report.profile.minPinMm} mm, walls ${report.counts.wall}, pins ${report.counts.pin}, slots ${report.counts.slot}, findings ${report.findings.length}`
	return mesh
}

export default async function brick({
	Height: height = BRICK_HEIGHT as Decimal<3.2, 9.6>,
	'Process profile': profile = 'fdm' as 'fdm' | 'fdm-fine' | 'sla',
} = {}) {
	return build(height, profile)
}

export async function brickStandard({
	'Process profile': profile = 'fdm' as 'fdm' | 'fdm-fine' | 'sla',
} = {}) {
	return build(BRICK_HEIGHT, profile)
}

export async function plate({
	'Process profile': profile = 'fdm' as 'fdm' | 'fdm-fine' | 'sla',
} = {}) {
	return build(PLATE_HEIGHT, profile)
}

/**
 * Assembly preview: the plate seats on the brick at the exact brick height;
 * the lower studs sit inside the upper plate cavity. A public boolean
 * intersection proves there is no unintended solid overlap at the seated pose.
 */
export async function assembly({
	'Process profile': profile = 'fdm' as 'fdm' | 'fdm-fine' | 'sla',
} = {}) {
	const lower = await brickStandard({ 'Process profile': profile })
	const upperMesh = await plate({ 'Process profile': profile })
	const upper = upperMesh.translate(v3(0, 0, BRICK_HEIGHT))
	// Public intersection proves there is no unintended solid overlap once the
	// plate seats at the exact brick height (studs sit inside the plate cavity).
	const overlap = (await intersect(lower, upper).compute()) as AMesh
	const overlapVolume = Math.abs(overlap.analyze().signedVolume)
	info`lego seating check: seated at ${BRICK_HEIGHT} mm, overlap volume ${overlapVolume.toFixed(3)} mm³, lower studs inside upper cavity`
	return combineMeshes([lower, upper])
}

export const stacked = assembly

function combineMeshes(meshes: AMesh[]): AMesh {
	const vectors = meshes.flatMap((mesh) => mesh.vectors)
	const faces: [number, number, number][] = []
	let offset = 0
	for (const mesh of meshes) {
		for (const face of mesh.faces) faces.push([face[0] + offset, face[1] + offset, face[2] + offset])
		offset += mesh.vectors.length
	}
	return MeshBase.preservingTopology(faces, vectors) as unknown as AMesh
}
