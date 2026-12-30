import type { Computable } from './computed/types'
import { analyzeGeometry } from './geometry-utils'
import type { Vec3Input } from './local-coordinate-frames'
import { type SelectionHandle, resolveSelectionBase } from './persistent-selection'
import { copyMeshSelectionMetadata } from './selection-metadata'
import { Vector3 } from './types/bunches'
import { AMesh, MeshBase } from './types/mesh'

type V3 = [number, number, number]
type Numbers3 = readonly [number, number, number]

const sub3 = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const add3 = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
const scale3 = (a: V3, s: number): V3 => [a[0] * s, a[1] * s, a[2] * s]
const dot3 = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const cross3 = (a: V3, b: V3): V3 => [
	a[1] * b[2] - a[2] * b[1],
	a[2] * b[0] - a[0] * b[2],
	a[0] * b[1] - a[1] * b[0],
]
const len3 = (a: V3): number => Math.hypot(a[0], a[1], a[2])
const norm3 = (a: V3): V3 => {
	const l = len3(a)
	return l > 0 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 0, 0]
}

const toV3 = (value: Vec3Input, label: string): V3 => {
	const raw = Array.isArray(value)
		? [value[0], value[1], value[2]]
		: [(value as { x?: unknown })?.x, (value as { y?: unknown })?.y, (value as { z?: unknown })?.z]
	if (
		!raw ||
		raw.length !== 3 ||
		(Array.isArray(value) && (value as readonly unknown[]).length !== 3) ||
		!raw.every((c) => typeof c === 'number' && Number.isFinite(c))
	)
		throw new Error(`draft: ${label} must have three finite numeric components`)
	return raw as V3
}

export type WallDraftSelection = SelectionHandle | readonly SelectionHandle[]

/** Options for computed `draftWalls` / `mesh.draft`, whose fields may be computed. */
export interface ComputableWallDraftOptions {
	selection?:
		| Computable<WallDraftSelection>
		| readonly (Computable<SelectionHandle> | SelectionHandle)[]
	walls?:
		| Computable<WallDraftSelection>
		| readonly (Computable<SelectionHandle> | SelectionHandle)[]
	pull?: Computable<Vec3Input>
	neutral?: Computable<Vec3Input | number>
	angle?: Computable<number>
	tolerance?: Computable<number>
}

export interface WallDraftOptions {
	/** Face selection handle(s) naming the walls to tilt. */
	selection?: WallDraftSelection
	/** Alias for `selection`. */
	walls?: WallDraftSelection
	/** Pull direction (axis) as a non-zero finite vector. Default `[0, 0, 1]`. */
	pull?: Vec3Input
	/**
	 * A point on the neutral plane perpendicular to `pull`, or a signed axial
	 * offset along `pull` from the origin. Default `[0, 0, 0]`.
	 */
	neutral?: Vec3Input | number
	/** Draft angle in radians. Positive tilts sections along `+pull` inward. */
	angle?: number
	/** Geometric tolerance for coplanar grouping, plane splitting and collapse. */
	tolerance?: number
}

export interface WallDraftWallReport {
	readonly faces: readonly number[]
	readonly normal: V3
	readonly direction: V3
	readonly verticesMoved: number
}

export interface WallDraftReport {
	readonly ok: boolean
	readonly status: 'drafted' | 'collapsed' | 'unresolved'
	readonly angle: number
	readonly pull: V3
	readonly neutral: V3
	readonly selectedFaces: readonly number[]
	readonly walls: readonly WallDraftWallReport[]
	readonly verticesMoved: number
	readonly vertices: number
	readonly triangles: number
	readonly volume: number
	readonly minFaceArea: number
	/** Original face index that collapsed or failed resolution, when known. */
	readonly failedFace?: number
	/** Selection handle name associated with the failed wall, when known. */
	readonly failedName?: string
	readonly message: string
}

export interface WallDraftResult {
	/** Present only when `report.ok` is true. Inputs are never mutated. */
	readonly mesh?: MeshBase
	readonly report: WallDraftReport
}

interface WorkingFace {
	idx: [number, number, number]
	sourceFace: number
}

interface WallGroup {
	faces: Set<number>
	normal: V3
	planeOffset: number
	representativeFace: number
	direction: V3
	name?: string
}

interface SplitOutcome {
	vectors: V3[]
	faces: WorkingFace[]
}

function signedVolumeRelative(faces: readonly Numbers3[], positions: readonly V3[]): number {
	const ref = positions[0] ?? [0, 0, 0]
	let volume = 0
	for (const face of faces) {
		const a = sub3(positions[face[0]], ref)
		const b = sub3(positions[face[1]], ref)
		const c = sub3(positions[face[2]], ref)
		volume += dot3(a, cross3(b, c)) / 6
	}
	return volume
}

function faceNormal(positions: readonly V3[], face: Numbers3): V3 {
	const [a, b, c] = [positions[face[0]], positions[face[1]], positions[face[2]]]
	return norm3(cross3(sub3(b, a), sub3(c, a)))
}

function faceArea(positions: readonly V3[], face: Numbers3): number {
	const [a, b, c] = [positions[face[0]], positions[face[1]], positions[face[2]]]
	return len3(cross3(sub3(b, a), sub3(c, a))) / 2
}

function edgeKey(a: number, b: number): string {
	return a < b ? `${a}:${b}` : `${b}:${a}`
}

/**
 * Split the connected crossing chain of selected walls at the neutral plane
 * (`t = dot(p - neutral, pull) = 0`) so sections on either side move
 * independently while the neutral section stays fixed. Faces sharing a split
 * edge are included so the mesh stays conforming; unrelated faces (and
 * disconnected components) keep their original topology.
 */
function splitAtNeutralPlane(
	faces: readonly WorkingFace[],
	vectors: readonly V3[],
	pull: V3,
	neutral: V3,
	tolerance: number,
	selectedSourceFaces: ReadonlySet<number>
): SplitOutcome {
	const outVectors: V3[] = vectors.map((p) => [...p] as V3)
	const t: number[] = outVectors.map((p) => dot3(sub3(p, neutral), pull))
	for (let i = 0; i < t.length; i++) if (Math.abs(t[i]) <= tolerance) t[i] = 0
	const splitVertices = new Map<string, number>()

	const sideOf = (index: number): -1 | 0 | 1 => {
		if (t[index] > tolerance) return 1
		if (t[index] < -tolerance) return -1
		return 0
	}

	// Map every edge that straddles the plane to all incident faces, then grow
	// the selected walls' crossing component along those edges.
	const crossingEdges = new Map<string, number[]>()
	for (let faceIndex = 0; faceIndex < faces.length; faceIndex++) {
		const face = faces[faceIndex]
		for (let i = 0; i < 3; i++) {
			const a = face.idx[i]
			const b = face.idx[(i + 1) % 3]
			if (sideOf(a) * sideOf(b) < 0) {
				const key = edgeKey(a, b)
				const incident = crossingEdges.get(key)
				if (incident) incident.push(faceIndex)
				else crossingEdges.set(key, [faceIndex])
			}
		}
	}
	const toSplit = new Set<number>()
	const queue: number[] = []
	for (let faceIndex = 0; faceIndex < faces.length; faceIndex++) {
		const face = faces[faceIndex]
		if (!selectedSourceFaces.has(face.sourceFace)) continue
		const sides = face.idx.map(sideOf)
		if (sides.some((s) => s > 0) && sides.some((s) => s < 0)) {
			toSplit.add(faceIndex)
			queue.push(faceIndex)
		}
	}
	while (queue.length > 0) {
		const faceIndex = queue.pop() as number
		const face = faces[faceIndex]
		for (let i = 0; i < 3; i++) {
			const a = face.idx[i]
			const b = face.idx[(i + 1) % 3]
			if (sideOf(a) * sideOf(b) >= 0) continue
			for (const neighbor of crossingEdges.get(edgeKey(a, b)) ?? []) {
				if (toSplit.has(neighbor)) continue
				toSplit.add(neighbor)
				queue.push(neighbor)
			}
		}
	}

	const outFaces: WorkingFace[] = []
	const intersectionOnEdge = (a: number, b: number): number => {
		const key = edgeKey(a, b)
		const existing = splitVertices.get(key)
		if (existing !== undefined) return existing
		const ta = t[a]
		const tb = t[b]
		const denom = ta - tb
		const f = Math.abs(denom) > 0 ? ta / denom : 0.5
		const p = add3(outVectors[a], scale3(sub3(outVectors[b], outVectors[a]), f))
		const index = outVectors.length
		outVectors.push(p)
		t.push(0)
		splitVertices.set(key, index)
		return index
	}

	const fan = (poly: number[], sourceFace: number): void => {
		if (poly.length < 3) return
		for (let i = 1; i + 1 < poly.length; i++) {
			const a = poly[0]
			const b = poly[i]
			const c = poly[i + 1]
			if (a === b || b === c || a === c) continue
			outFaces.push({ idx: [a, b, c], sourceFace })
		}
	}

	for (let faceIndex = 0; faceIndex < faces.length; faceIndex++) {
		const face = faces[faceIndex]
		const [a, b, c] = face.idx
		if (!toSplit.has(faceIndex)) {
			outFaces.push({ idx: [a, b, c], sourceFace: face.sourceFace })
			continue
		}
		const sides = [sideOf(a), sideOf(b), sideOf(c)]
		const ring = [a, b, c]
		const plus: number[] = []
		const minus: number[] = []
		for (let i = 0; i < 3; i++) {
			const current = ring[i]
			const next = ring[(i + 1) % 3]
			const sc = sides[i]
			const sn = sides[(i + 1) % 3]
			if (sc >= 0) plus.push(current)
			if (sc <= 0) minus.push(current)
			if (sc * sn < 0) {
				const split = intersectionOnEdge(current, next)
				plus.push(split)
				minus.push(split)
			}
		}
		fan(plus, face.sourceFace)
		fan(minus, face.sourceFace)
	}
	return { vectors: outVectors, faces: outFaces }
}

function selectionList(selection: WallDraftSelection | undefined): readonly SelectionHandle[] {
	if (!selection) return []
	return Array.isArray(selection)
		? (selection as readonly SelectionHandle[])
		: [selection as SelectionHandle]
}

function firstFaceOfHandle(handle: SelectionHandle): number | undefined {
	const snapshot = handle.snapshot
	return snapshot.kind === 'face' ? snapshot.faces[0] : undefined
}

/**
 * Draft or taper selected planar walls about a neutral plane along a pull
 * direction.
 *
 * The neutral plane is perpendicular to `pull` through `neutral`. The
 * selected planar walls' connected crossing chain is split along that plane
 * conformingly, and each vertex at signed axial distance `t` moves by
 * `-t * tan(angle) * normalize(n - (n·u)u)` where `n` is the wall's outward
 * normal and `u` is the unit pull direction. Vertices on the neutral plane
 * stay fixed, incident neighbors retrim along their shared edges, and positive
 * `angle` tapers toward `+pull`. A zero angle returns an unchanged topology
 * and geometry copy. Reversing `pull` reverses the slope while keeping
 * neutral-plane dimensions fixed.
 *
 * Returns `{ mesh, report }` on success. When the displacement collapses or
 * inverts a wall or a neighbor, the input selection is unresolved, or a wall
 * cannot be tilted (normal parallel to pull), the result omits `mesh` and the
 * report identifies the offending face (`failedFace`, `failedName`).
 */
export function draftMesh(mesh: AMesh, options: WallDraftOptions): WallDraftResult {
	if (!options || typeof options !== 'object' || Array.isArray(options))
		throw new Error('draft: options must be an object')
	const rawSelection = options.selection ?? options.walls
	if (!rawSelection) throw new Error('draft: selection (or walls) with face handles is required')
	const handles = selectionList(rawSelection)
	if (handles.length === 0) throw new Error('draft: selection must name at least one wall face')
	const angle = options.angle ?? 0
	if (typeof angle !== 'number' || !Number.isFinite(angle))
		throw new Error(`draft: angle must be a finite number in radians (got ${String(angle)})`)
	const pullRaw = options.pull ?? [0, 0, 1]
	const pullDir = norm3(toV3(pullRaw, 'pull'))
	if (!(len3(pullDir) > 0)) throw new Error('draft: pull must be a non-zero vector')
	let neutral: V3
	if (typeof options.neutral === 'number') {
		if (!Number.isFinite(options.neutral))
			throw new Error(`draft: neutral offset must be finite (got ${options.neutral})`)
		neutral = scale3(pullDir, options.neutral)
	} else if (options.neutral === undefined) {
		neutral = [0, 0, 0]
	} else {
		neutral = toV3(options.neutral, 'neutral')
	}
	const toleranceOption = options.tolerance
	if (
		toleranceOption !== undefined &&
		(typeof toleranceOption !== 'number' ||
			!Number.isFinite(toleranceOption) ||
			toleranceOption < 0)
	)
		throw new Error(
			`draft: tolerance must be a finite non-negative number (got ${toleranceOption})`
		)

	const baseReport = {
		angle,
		pull: pullDir,
		neutral,
	}
	const inputFaces: WorkingFace[] = mesh.faces.map((face, index) => ({
		idx: [face[0], face[1], face[2]],
		sourceFace: index,
	}))
	const inputVectors: V3[] = mesh.vectors.map((p) => [p[0], p[1], p[2]])

	const fail = (
		status: WallDraftReport['status'],
		message: string,
		extra: Partial<
			Pick<WallDraftReport, 'failedFace' | 'failedName' | 'selectedFaces' | 'walls'>
		> = {}
	): WallDraftResult => ({
		report: {
			ok: false,
			status,
			...baseReport,
			selectedFaces: extra.selectedFaces ?? [],
			walls: extra.walls ?? [],
			verticesMoved: 0,
			vertices: inputVectors.length,
			triangles: inputFaces.length,
			volume: 0,
			minFaceArea: 0,
			...(extra.failedFace !== undefined ? { failedFace: extra.failedFace } : {}),
			...(extra.failedName !== undefined ? { failedName: extra.failedName } : {}),
			message,
		},
	})

	// Resolve every handle against the unmodified input before touching geometry.
	const selectedFaceNames = new Map<number, string>()
	const selectedFaceSet = new Set<number>()
	for (const handle of handles) {
		const resolved = resolveSelectionBase(mesh, handle)
		if (resolved.status !== 'resolved' || resolved.kind !== 'face' || resolved.faces.length === 0) {
			const failedFace = firstFaceOfHandle(handle)
			return fail(
				'unresolved',
				`draft: selection "${handle.name}" is ${resolved.status} (${resolved.message}); no modified mesh returned`,
				{
					failedFace,
					failedName: handle.name,
				}
			)
		}
		for (const faceIndex of resolved.faces) {
			if (faceIndex < 0 || faceIndex >= mesh.faces.length)
				throw new Error(`draft: selection "${handle.name}" resolved to invalid face ${faceIndex}`)
			selectedFaceSet.add(faceIndex)
			if (!selectedFaceNames.has(faceIndex)) selectedFaceNames.set(faceIndex, handle.name)
		}
	}
	const selectedFaces = [...selectedFaceSet].sort((a, b) => a - b)

	// Reject inputs that are not closed, consistently oriented positive solids.
	const inputStats = analyzeGeometry(mesh, { diagnostics: 'silent' })
	const inputVolume = signedVolumeRelative(
		inputFaces.map((f) => f.idx),
		inputVectors
	)
	if (
		!inputStats.isWatertight ||
		!inputStats.isManifold ||
		!inputStats.isConsistentOrientation ||
		inputStats.degenerateFaces > 0 ||
		inputStats.invalidIndices > 0 ||
		inputStats.nonFiniteVertices > 0 ||
		!(inputVolume > 0) ||
		inputFaces.length === 0
	)
		throw new Error(
			`draft requires a closed manifold solid with consistent orientation and positive volume (printability: ${inputStats.printability})`
		)

	const bboxMin: V3 = [
		Math.min(...inputVectors.map((p) => p[0])),
		Math.min(...inputVectors.map((p) => p[1])),
		Math.min(...inputVectors.map((p) => p[2])),
	]
	const bboxMax: V3 = [
		Math.max(...inputVectors.map((p) => p[0])),
		Math.max(...inputVectors.map((p) => p[1])),
		Math.max(...inputVectors.map((p) => p[2])),
	]
	const scale = Math.max(len3(sub3(bboxMax, bboxMin)), 1)
	const tolerance = toleranceOption ?? scale * 1e-9
	const planeTolerance = Math.max(tolerance, scale * 1e-9)

	// Group selected coplanar faces into walls and compute each draft direction.
	const walls: WallGroup[] = []
	for (const faceIndex of selectedFaces) {
		const face = mesh.faces[faceIndex]
		const normal = faceNormal(inputVectors, face)
		const offset = dot3(normal, inputVectors[face[0]])
		let wall = walls.find(
			(candidate) =>
				dot3(candidate.normal, normal) > 1 - 1e-8 &&
				Math.abs(candidate.planeOffset - offset) <= planeTolerance
		)
		if (!wall) {
			wall = {
				faces: new Set<number>(),
				normal,
				planeOffset: offset,
				representativeFace: faceIndex,
				direction: [0, 0, 0],
				name: selectedFaceNames.get(faceIndex),
			}
			walls.push(wall)
		}
		wall.faces.add(faceIndex)
	}
	const wallReports: WallDraftWallReport[] = []
	for (const wall of walls) {
		// Recompute an area-weighted normal over the coplanar group.
		const weighted: V3 = [0, 0, 0]
		for (const faceIndex of wall.faces) {
			const face = mesh.faces[faceIndex]
			const [a, b, c] = [inputVectors[face[0]], inputVectors[face[1]], inputVectors[face[2]]]
			const cross = cross3(sub3(b, a), sub3(c, a))
			weighted[0] += cross[0]
			weighted[1] += cross[1]
			weighted[2] += cross[2]
		}
		const normal = norm3(weighted)
		const projected = sub3(normal, scale3(pullDir, dot3(normal, pullDir)))
		const projectedLength = len3(projected)
		if (!(projectedLength > 1e-9)) {
			wallReports.push({
				faces: [...wall.faces].sort((a, b) => a - b),
				normal,
				direction: [0, 0, 0],
				verticesMoved: 0,
			})
			return fail(
				'collapsed',
				`draft: face ${wall.representativeFace} (${selectedFaceNames.get(wall.representativeFace) ?? 'selected wall'}) has normal parallel to the pull direction; it cannot be tilted`,
				{
					failedFace: wall.representativeFace,
					failedName: selectedFaceNames.get(wall.representativeFace),
					selectedFaces,
					walls: wallReports,
				}
			)
		}
		wall.normal = normal
		// Positive draft moves sections along +pull inward (opposite the wall's
		// outward horizontal normal).
		wall.direction = scale3(projected, -1 / projectedLength)
		wallReports.push({
			faces: [...wall.faces].sort((a, b) => a - b),
			normal,
			direction: wall.direction,
			verticesMoved: 0,
		})
	}

	// A zero angle is an identity operation: return an unchanged copy with the
	// original topology so selections and face counts are not disturbed.
	if (angle === 0) {
		const resultMesh = MeshBase.preservingTopology(
			inputFaces.map((face) => face.idx),
			inputVectors.map((p) => new Vector3(p[0], p[1], p[2]))
		)
		let minFaceArea = Number.POSITIVE_INFINITY
		for (const face of inputFaces)
			minFaceArea = Math.min(minFaceArea, faceArea(inputVectors, face.idx))
		if (!Number.isFinite(minFaceArea)) minFaceArea = 0
		copyMeshSelectionMetadata(mesh, resultMesh, {
			operation: 'draft',
			angle,
			pull: pullDir,
			neutral,
		})
		return {
			mesh: resultMesh,
			report: {
				ok: true,
				status: 'drafted',
				...baseReport,
				selectedFaces,
				walls: wallReports,
				verticesMoved: 0,
				vertices: inputVectors.length,
				triangles: inputFaces.length,
				volume: inputVolume,
				minFaceArea,
				message:
					`draft: 0 deg identity copy for ${wallReports.length} wall(s) ` +
					`about neutral plane at ${neutral.map((v) => v.toFixed(3)).join(', ')}, 0 vertices moved`,
			},
		}
	}

	const split = splitAtNeutralPlane(
		inputFaces,
		inputVectors,
		pullDir,
		neutral,
		planeTolerance,
		selectedFaceSet
	)
	const vectors = split.vectors
	const workingFaces = split.faces
	const tAt = (p: V3): number => {
		const t = dot3(sub3(p, neutral), pullDir)
		return Math.abs(t) <= planeTolerance ? 0 : t
	}

	// Accumulate each wall's displacement once per wall vertex.
	const delta: V3[] = vectors.map(() => [0, 0, 0])
	const wallMovedVertices: Set<number>[] = walls.map(() => new Set<number>())
	const movedByVertex: Set<number>[] = vectors.map(() => new Set<number>())
	for (let wallIndex = 0; wallIndex < walls.length; wallIndex++) {
		const wall = walls[wallIndex]
		const faceSet = wall.faces
		const vertexSet = new Set<number>()
		for (const face of workingFaces) {
			if (!faceSet.has(face.sourceFace)) continue
			for (const index of face.idx) vertexSet.add(index)
		}
		const tan = Math.tan(angle)
		for (const index of vertexSet) {
			const t = tAt(vectors[index])
			if (t === 0) continue
			const displacement = scale3(wall.direction, t * tan)
			delta[index] = add3(delta[index], displacement)
			wallMovedVertices[wallIndex].add(index)
			movedByVertex[index].add(wallIndex)
		}
	}

	// Apply the signed displacement. `t * tan` is already signed along pull, and
	// `direction` is inward for positive t; reversing pull reverses `t`.
	const movedVectors = vectors.map((p, index) => add3(p, delta[index]))
	let movedCount = 0
	for (const index of delta.keys()) if (len3(delta[index]) > 1e-15) movedCount++

	const resultingFaceList: Numbers3[] = workingFaces.map((f) => f.idx)
	const areaTolerance = Math.max(scale * scale * 1e-18, 1e-18)

	const identifyWallForFace = (face: WorkingFace): { face: number; name?: string } => {
		const faceVertices = new Set(face.idx)
		let best: { wall: WallGroup; overlap: number } | undefined
		for (let i = 0; i < walls.length; i++) {
			let overlap = 0
			for (const index of faceVertices) {
				if (movedByVertex[index]?.has(i)) overlap++
			}
			if (overlap > 0 && (!best || overlap > best.overlap)) best = { wall: walls[i], overlap }
		}
		if (best) {
			return {
				face: best.wall.representativeFace,
				name: selectedFaceNames.get(best.wall.representativeFace),
			}
		}
		return {
			face: face.sourceFace,
			name: selectedFaceNames.get(face.sourceFace),
		}
	}

	// Detect collapsed, inverted or degenerate faces, identifying the face.
	let failed: { face: number; name?: string; reason: string } | undefined
	for (const face of workingFaces) {
		const area = faceArea(movedVectors, face.idx)
		const before = faceArea(vectors, face.idx)
		if (area <= areaTolerance && before > areaTolerance) {
			const owner = identifyWallForFace(face)
			failed = {
				...owner,
				reason: `face ${owner.face} (${owner.name ?? 'neighbor'}) collapsed while drafting`,
			}
			break
		}
		if (area > areaTolerance) {
			const after = faceNormal(movedVectors, face.idx)
			const beforeNormal = faceNormal(vectors, face.idx)
			if (dot3(after, beforeNormal) < -0.5) {
				const owner = identifyWallForFace(face)
				failed = {
					...owner,
					reason: `face ${owner.face} (${owner.name ?? 'neighbor'}) inverted while drafting`,
				}
				break
			}
		}
	}
	if (!failed) {
		for (const wall of walls) {
			for (const face of workingFaces) {
				if (!wall.faces.has(face.sourceFace)) continue
				const area = faceArea(movedVectors, face.idx)
				const before = faceArea(vectors, face.idx)
				if (area <= areaTolerance && before > areaTolerance) {
					failed = {
						face: wall.representativeFace,
						name: selectedFaceNames.get(wall.representativeFace),
						reason: `face ${wall.representativeFace} (${selectedFaceNames.get(wall.representativeFace) ?? 'selected wall'}) collapsed while drafting`,
					}
					break
				}
			}
			if (failed) break
		}
	}

	if (!failed) {
		const resultVolume = signedVolumeRelative(resultingFaceList, movedVectors)
		if (!(resultVolume > 0)) {
			const owner = walls[0]
			const failedFace = owner?.representativeFace ?? selectedFaces[0]
			failed = {
				face: failedFace,
				name: selectedFaceNames.get(failedFace),
				reason: `face ${failedFace} (${selectedFaceNames.get(failedFace) ?? 'selected wall'}) produced non-positive oriented volume`,
			}
		}
	}

	if (failed) {
		return fail('collapsed', `draft: ${failed.reason}; no modified mesh returned`, {
			failedFace: failed.face,
			failedName: failed.name,
			selectedFaces,
			walls: wallReports,
		})
	}

	// Verify topology/orientation/positive volume on the assembled result.
	const resultMesh = MeshBase.preservingTopology(
		resultingFaceList,
		movedVectors.map((p) => new Vector3(p[0], p[1], p[2]))
	)
	const resultStats = analyzeGeometry(resultMesh, { diagnostics: 'silent' })
	const resultVolume = signedVolumeRelative(resultingFaceList, movedVectors)
	if (
		!resultStats.isWatertight ||
		!resultStats.isManifold ||
		!resultStats.isConsistentOrientation ||
		resultStats.degenerateFaces > 0 ||
		resultStats.boundaryEdges > 0 ||
		resultStats.nonManifoldEdges > 0 ||
		!(resultVolume > 0)
	) {
		const owner = walls[0]
		const failedFace = owner?.representativeFace ?? selectedFaces[0]
		return fail(
			'collapsed',
			`draft: face ${failedFace} (${selectedFaceNames.get(failedFace) ?? 'selected wall'}) produced an invalid solid (${resultStats.printability}); no modified mesh returned`,
			{
				failedFace,
				failedName: selectedFaceNames.get(failedFace),
				selectedFaces,
				walls: wallReports,
			}
		)
	}

	let minFaceArea = Number.POSITIVE_INFINITY
	for (const face of resultingFaceList)
		minFaceArea = Math.min(minFaceArea, faceArea(movedVectors, face))
	if (!Number.isFinite(minFaceArea)) minFaceArea = 0

	copyMeshSelectionMetadata(mesh, resultMesh, {
		operation: 'draft',
		angle,
		pull: pullDir,
		neutral,
	})

	const finalWallReports = wallReports.map((entry, index) => ({
		...entry,
		verticesMoved: wallMovedVertices[index]?.size ?? 0,
	}))
	return {
		mesh: resultMesh,
		report: {
			ok: true,
			status: 'drafted',
			...baseReport,
			selectedFaces,
			walls: finalWallReports,
			verticesMoved: movedCount,
			vertices: movedVectors.length,
			triangles: resultingFaceList.length,
			volume: resultVolume,
			minFaceArea,
			message:
				`draft: ${finalWallReports.length} wall(s) tilted by ${((angle * 180) / Math.PI).toFixed(3)} deg ` +
				`about neutral plane at ${neutral.map((v) => v.toFixed(3)).join(', ')}, ` +
				`${movedCount} vertices moved`,
		},
	}
}

/** Alias for {@link draftMesh}. */
export const draftWallsBase = draftMesh
