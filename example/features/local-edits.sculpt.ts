/**
 * Compare the same pocket diameter in both versions of the plate to check the local edit
 * against a full rebuild.
 */
import {
	type Decimal,
	type Integer,
	Mesh,
	analyzeGeometry,
	localMeshEdit,
	planarFace,
	sewSurfaces,
	v3,
} from 'tsculpt'

const CELL_WIDTH = 14
const CELL_DEPTH = 14
const THICKNESS = 5
const BASE_DIAMETER = 5
const SEGMENTS = 12

function circlePoints(cx: number, z: number, radius: number): [number, number, number][] {
	return Array.from({ length: SEGMENTS }, (_, i) => {
		const angle = (2 * Math.PI * i) / SEGMENTS
		return [cx + radius * Math.cos(angle), radius * Math.sin(angle), z]
	})
}

function wallMesh(cx: number, radius: number) {
	const zTop = THICKNESS / 2
	const zBot = -THICKNESS / 2
	const vectors: ReturnType<typeof v3>[] = []
	const top: number[] = []
	const bottom: number[] = []
	for (let i = 0; i < SEGMENTS; i++) {
		const angle = (2 * Math.PI * i) / SEGMENTS
		const x = cx + radius * Math.cos(angle)
		const y = radius * Math.sin(angle)
		top.push(vectors.length)
		vectors.push(v3(x, y, zTop))
		bottom.push(vectors.length)
		vectors.push(v3(x, y, zBot))
	}
	const faces: [number, number, number][] = []
	for (let i = 0; i < SEGMENTS; i++) {
		const j = (i + 1) % SEGMENTS
		faces.push([top[i], top[j], bottom[j]])
		faces.push([top[i], bottom[j], bottom[i]])
	}
	return new Mesh({ faces, vectors })
}

async function tilePatch(cx: number, diameter: number) {
	const x0 = cx - CELL_WIDTH / 2
	const x1 = cx + CELL_WIDTH / 2
	const y0 = -CELL_DEPTH / 2
	const y1 = CELL_DEPTH / 2
	const zTop = THICKNESS / 2
	const zBot = -THICKNESS / 2
	const radius = diameter / 2
	const top = await planarFace({
		outer: [v3(x0, y0, zTop), v3(x1, y0, zTop), v3(x1, y1, zTop), v3(x0, y1, zTop)],
		holes: [circlePoints(cx, zTop, radius)],
		normal: v3(0, 0, 1),
	}).compute()
	const bottom = await planarFace({
		outer: [v3(x0, y0, zBot), v3(x0, y1, zBot), v3(x1, y1, zBot), v3(x1, y0, zBot)],
		holes: [circlePoints(cx, zBot, radius)],
		normal: v3(0, 0, -1),
	}).compute()
	const wall = wallMesh(cx, radius)
	const { mesh, report } = await sewSurfaces([top, bottom, wall], {
		tolerance: 1e-6,
	}).compute()
	if (!report.ok) throw new Error('local-edits: failed to sew tile patch')
	return mesh
}

function tileCenter(tileIndex: number, tileCount: number) {
	return (tileIndex - (tileCount - 1) / 2) * CELL_WIDTH
}

async function plateMesh(radii: readonly number[]) {
	const tileCount = radii.length
	const totalWidth = tileCount * CELL_WIDTH
	const left = -totalWidth / 2
	const right = totalWidth / 2
	const y0 = -CELL_DEPTH / 2
	const y1 = CELL_DEPTH / 2
	const zTop = THICKNESS / 2
	const zBot = -THICKNESS / 2
	const panels = []
	for (let i = 0; i < tileCount; i++) {
		const cx = tileCenter(i, tileCount)
		const x0 = cx - CELL_WIDTH / 2
		const x1 = cx + CELL_WIDTH / 2
		panels.push(await tilePatch(cx, radii[i] * 2))
		panels.push(
			await planarFace({
				outer: [v3(x0, y0, zBot), v3(x1, y0, zBot), v3(x1, y0, zTop), v3(x0, y0, zTop)],
				normal: v3(0, -1, 0),
			}).compute()
		)
		panels.push(
			await planarFace({
				outer: [v3(x1, y1, zBot), v3(x0, y1, zBot), v3(x0, y1, zTop), v3(x1, y1, zTop)],
				normal: v3(0, 1, 0),
			}).compute()
		)
	}
	panels.push(
		await planarFace({
			outer: [v3(left, y1, zBot), v3(left, y0, zBot), v3(left, y0, zTop), v3(left, y1, zTop)],
			normal: v3(-1, 0, 0),
		}).compute()
	)
	panels.push(
		await planarFace({
			outer: [v3(right, y0, zBot), v3(right, y1, zBot), v3(right, y1, zTop), v3(right, y0, zTop)],
			normal: v3(1, 0, 0),
		}).compute()
	)
	const { mesh, report } = await sewSurfaces(panels, { tolerance: 1e-6 }).compute()
	if (!report.ok || report.unmatchedEdges !== 0)
		throw new Error(`local-edits: plate sew failed (${report.unmatchedEdges} unmatched edges)`)
	return mesh
}

function tileSelection(tileIndex: number, tileCount: number) {
	const cx = tileCenter(tileIndex, tileCount)
	const x0 = cx - CELL_WIDTH / 2
	const x1 = cx + CELL_WIDTH / 2
	const y0 = -CELL_DEPTH / 2
	const y1 = CELL_DEPTH / 2
	const eps = 1e-6
	return (face: { centroid: readonly [number, number, number] }) =>
		face.centroid[0] > x0 + eps &&
		face.centroid[0] < x1 - eps &&
		face.centroid[1] > y0 + eps &&
		face.centroid[1] < y1 - eps
}

/**
 * A plate has one edited tile pocket and remote repeated pockets. Changing the edited
 * diameter rebuilds only that tile's top/bottom annuli and pocket wall against locked
 * outer rectangle boundary edges, preserving remote faces, vertices and handles.
 */
export default async function localEdits({
	/** Pocket diameter */ diameter = 8 as Decimal<3, 11>,
	/** Remote pockets */ remote = 2 as Integer<1, 5>,
} = {}) {
	const tileCount = remote + 1
	const radii = Array.from({ length: tileCount }, () => BASE_DIAMETER / 2)
	const host = await plateMesh(radii)
	const edited = host.select('edited pocket', {
		kind: 'face',
		predicate: tileSelection(0, tileCount),
	})
	const remotePocket = host.select('remote pocket', {
		kind: 'face',
		predicate: tileSelection(tileCount - 1, tileCount),
	})
	const resolvedBefore = host.resolveSelection(remotePocket)
	const { mesh, report } = await localMeshEdit({
		host,
		dependencies: edited,
		edit: async () => await tilePatch(tileCenter(0, tileCount), diameter),
	}).compute()
	if (!report.ok || !mesh) throw new Error(`local-edits: ${report.message}`)
	const resolvedAfter = mesh.resolveSelection(remotePocket)
	const volume = analyzeGeometry(mesh, { diagnostics: 'silent' }).volume
	console.warn(
		`local-edits: rebuilt ${report.dirtyFaceCount} of ${host.faces.length} faces ` +
			`(scope ${report.scope}), remote pocket ${resolvedAfter.status} ` +
			`(${resolvedBefore.faces.length} -> ${resolvedAfter.status === 'resolved' ? resolvedAfter.faces.length : 0} faces), ` +
			`volume ${volume.toFixed(2)}`
	)
	return mesh
}

/** This version rebuilds the entire plate when the diameter changes. */
export async function fullRebuild({
	/** Pocket diameter */ diameter = 8 as Decimal<3, 11>,
	/** Remote pockets */ remote = 2 as Integer<1, 5>,
} = {}) {
	const tileCount = remote + 1
	const radii = Array.from({ length: tileCount }, (_, i) =>
		i === 0 ? diameter / 2 : BASE_DIAMETER / 2
	)
	const mesh = await plateMesh(radii)
	console.warn(
		`local-edits: full rebuild volume ${analyzeGeometry(mesh, { diagnostics: 'silent' }).volume.toFixed(2)}`
	)
	return mesh
}
