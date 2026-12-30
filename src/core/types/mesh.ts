import { markComputedMethod } from '../computed/decorators'
import {
	type ComputableFeaturePatternMethodOptions,
	type FeaturePatternMethodOptions,
	type FeaturePatternOptions,
	type FeaturePatternResult,
	featurePatternBase,
} from '../feature-patterns'
import {
	type AnalyzeOptions,
	type GeometryStats,
	type MeshSmoothOptions,
	type RepairOptions,
	type RepairReport,
	analyzeGeometry,
	cutMeshByPlane,
	faceNormals,
	repairMesh,
	sectionMesh,
	smoothMesh,
	vertexNormals,
} from '../geometry-utils'
import { type HoleSpec, holesMesh } from '../holes'
import {
	type LocalMeshEditOptions,
	type LocalMeshEditResult,
	localMeshEditBase,
} from '../local-mesh-edits'
import { projectMesh, thickenMesh } from '../mesh-projection-thickening'
import {
	type MeshDecimationOptions,
	type MeshSubdivisionOptions,
	decimateMesh,
	subdivideMesh,
} from '../mesh-subdivision-decimation'
import { VectorMap } from '../optimizations'
import type { SelectionHandle as WallDraftHandle } from '../persistent-selection'
import {
	type ResolveSelectionOptions,
	type SelectionCriteria,
	type SelectionHandle,
	type SelectionOptions,
	type SelectionResult,
	nameSelectionBase,
	resolveSelectionBase,
} from '../persistent-selection'
import { copyMeshSelectionMetadata } from '../selection-metadata'
import { shellMesh } from '../shell'
import {
	type SolidDeformationOptions,
	type SolidDeformationResult,
	deformSolidBase,
} from '../solid-deformation'
import {
	type SolidChamferOptions,
	type SolidFilletOptions,
	type SolidFilletRadiusInput,
	chamferMesh,
	filletMesh,
} from '../solid-fillet-chamfer'
import {
	type SurfaceSewingOptions,
	type SurfaceSewingResult,
	sewSurfacesBase,
} from '../surface-sewing'
import { MaybePromise } from '../ts/async'
import { cached } from '../ts/decorators'
import di from '../ts/di'
import {
	type ComputableWallDraftOptions,
	type WallDraftOptions,
	type WallDraftResult,
	type WallDraftSelection,
	draftMesh,
} from '../wall-draft'
import { Matrix4, Vector, Vector3 } from './bunches'
import type { AContour, Contour } from './contour'

const { union3, subtract3, intersect3, hull3 } = di()
type Numbers3 = readonly [number, number, number]

export type MeshPatternMode = 'union' | 'merge'
export interface MeshPatternOptions {
	mode?: MeshPatternMode
}
export interface CircularArrayOptions extends MeshPatternOptions {
	axis?: Vector3
	center?: Vector3
	angle?: number
}

function assertPatternCount(count: number, label = 'count'): number {
	if (!Number.isFinite(count) || !Number.isInteger(count) || count < 1)
		throw new Error(`${label} must be a positive integer (got ${count})`)
	return count
}

function assertFiniteComponents(value: readonly number[], label: string): void {
	if (!value || value.length === 0 || ![...value].every(Number.isFinite))
		throw new Error(`${label} must have finite components`)
}

function patternMode(options?: MeshPatternOptions | MeshPatternMode): MeshPatternMode {
	const mode = typeof options === 'string' ? options : options?.mode
	if (mode === undefined) return 'union'
	if (mode !== 'union' && mode !== 'merge')
		throw new Error(`Pattern mode must be 'union' or 'merge' (got ${String(mode)})`)
	return mode
}

function componentsOf(
	value: Vector3 | readonly [number, number, number] | { x?: number; y?: number; z?: number },
	label: string
): [number, number, number] {
	const raw = Array.isArray(value)
		? [value[0], value[1], value[2]]
		: [(value as { x?: number })?.x, (value as { y?: number })?.y, (value as { z?: number })?.z]
	assertFiniteComponents(raw as number[], label)
	return raw as [number, number, number]
}

function applyMatrixToPoint(
	matrix: Matrix4,
	point: readonly [number, number, number]
): [number, number, number] {
	const x =
		point[0] * matrix.m(0, 0) +
		point[1] * matrix.m(0, 1) +
		point[2] * matrix.m(0, 2) +
		matrix.m(0, 3)
	const y =
		point[0] * matrix.m(1, 0) +
		point[1] * matrix.m(1, 1) +
		point[2] * matrix.m(1, 2) +
		matrix.m(1, 3)
	const z =
		point[0] * matrix.m(2, 0) +
		point[1] * matrix.m(2, 1) +
		point[2] * matrix.m(2, 2) +
		matrix.m(2, 3)
	const w =
		point[0] * matrix.m(3, 0) +
		point[1] * matrix.m(3, 1) +
		point[2] * matrix.m(3, 2) +
		matrix.m(3, 3)
	if (w !== 1 && w !== 0) return [x / w, y / w, z / w]
	return [x, y, z]
}

function mergeMeshCopies(copies: AMesh[]): Mesh {
	const vectors: Vector3[] = []
	const faces: Numbers3[] = []
	for (const copy of copies) {
		const offset = vectors.length
		vectors.push(...copy.vectors)
		for (const face of copy.faces)
			faces.push([face[0] + offset, face[1] + offset, face[2] + offset])
	}
	// Preserve the concatenated indices exactly: the `Mesh` constructor's
	// epsilon welding would merge vertices that different copies happen to
	// share (e.g. copies touching at one vertex) and renumber their faces.
	return Mesh.preservingTopology(faces, vectors)
}

export abstract class AMesh {
	abstract readonly faces: readonly Numbers3[]
	abstract readonly vectors: readonly Vector3[]

	@cached
	get verticed() {
		const vectors = this.vectors
		return this.faces.map((face) => face.map((i) => vectors[i]) as [Vector3, Vector3, Vector3])
	}

	map(fct: (v: Vector3) => Vector3): Mesh {
		const result = new Mesh(this.faces, this.vectors.map(fct))
		copyMeshSelectionMetadata(this, result, { operation: 'map' }, (point) => {
			const mapped = fct(new Vector3(point[0], point[1], point[2]))
			return [mapped[0], mapped[1], mapped[2]]
		})
		return result
	}

	/** Name a face, edge or vertex selection and return its persistent handle. */
	select(name: string, criteria: SelectionCriteria, options?: SelectionOptions): SelectionHandle {
		return nameSelectionBase(this, name, criteria, options)
	}

	/** Resolve a persistent selection handle against this mesh. */
	resolveSelection(handle: SelectionHandle, options?: ResolveSelectionOptions): SelectionResult {
		return resolveSelectionBase(this, handle, options)
	}

	translate(t: Vector3): AMesh {
		const translationMatrix = new Matrix4(1, 0, 0, t[0], 0, 1, 0, t[1], 0, 0, 1, t[2], 0, 0, 0, 1)
		return this.transform(translationMatrix)
	}

	scale(s: number | Vector3): AMesh {
		const scaleVector = typeof s === 'number' ? new Vector3(s, s, s) : s
		const scaleMatrix = new Matrix4(
			scaleVector[0],
			0,
			0,
			0,
			0,
			scaleVector[1],
			0,
			0,
			0,
			0,
			scaleVector[2],
			0,
			0,
			0,
			0,
			1
		)
		return this.transform(scaleMatrix)
	}

	bbox(): { min: Vector3; max: Vector3 } {
		return {
			min: Vector.min(...this.vectors),
			max: Vector.max(...this.vectors),
		}
	}

	// Transformation methods that create MatrixedMesh instances
	transform(matrix: Matrix4): AMesh {
		return new MatrixedMesh(this, matrix)
	}

	rotateX(angle: number): AMesh {
		const cos = Math.cos(angle)
		const sin = Math.sin(angle)
		const rotationMatrix = new Matrix4(1, 0, 0, 0, 0, cos, -sin, 0, 0, sin, cos, 0, 0, 0, 0, 1)
		return this.transform(rotationMatrix)
	}

	rotateY(angle: number): AMesh {
		const cos = Math.cos(angle)
		const sin = Math.sin(angle)
		const rotationMatrix = new Matrix4(cos, 0, sin, 0, 0, 1, 0, 0, -sin, 0, cos, 0, 0, 0, 0, 1)
		return this.transform(rotationMatrix)
	}

	rotateZ(angle: number): AMesh {
		const cos = Math.cos(angle)
		const sin = Math.sin(angle)
		const rotationMatrix = new Matrix4(cos, -sin, 0, 0, sin, cos, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1)
		return this.transform(rotationMatrix)
	}

	/**
	 * Rotate around `axis` by `angle` radians (right-hand rule).
	 *
	 * The axis direction matters: rotating around (-1, 0, 0) by `a` is the
	 * same as `rotateX(-a)` — the normalized axis sign is applied to the
	 * angle. When `angle` is omitted, the rotation-vector convention
	 * applies: the axis magnitude is the angle (`rotate(v3(0, 0, -1.5))`
	 * rotates around Z by -1.5), with the axis sign negating it. A zero
	 * axis has no direction and rotates by nothing (identity), regardless
	 * of any explicit angle.
	 */
	rotate(axis: Vector3, angle?: number): AMesh {
		const { x: ax, y: ay, z: az } = axis
		if (ax === 0 && ay === 0 && az === 0) return this

		// A single component already contains the signed rotation-vector angle.
		if (ax === 0 && ay === 0) return this.rotateZ(angle === undefined ? az : Math.sign(az) * angle)
		if (ay === 0 && az === 0) return this.rotateX(angle === undefined ? ax : Math.sign(ax) * angle)
		if (ax === 0 && az === 0) return this.rotateY(angle === undefined ? ay : Math.sign(ay) * angle)

		// Scale first so even subnormal or very large axes retain their direction.
		const scale = Math.max(Math.abs(ax), Math.abs(ay), Math.abs(az))
		const scaledX = ax / scale
		const scaledY = ay / scale
		const scaledZ = az / scale
		const length = Math.hypot(scaledX, scaledY, scaledZ)
		const x = scaledX / length
		const y = scaledY / length
		const z = scaledZ / length
		const rotationAngle = angle ?? scale * length

		const cos = Math.cos(rotationAngle)
		const sin = Math.sin(rotationAngle)
		const oneMinusCos = 1 - cos

		const rotationMatrix = new Matrix4(
			cos + x * x * oneMinusCos,
			x * y * oneMinusCos - z * sin,
			x * z * oneMinusCos + y * sin,
			0,
			y * x * oneMinusCos + z * sin,
			cos + y * y * oneMinusCos,
			y * z * oneMinusCos - x * sin,
			0,
			z * x * oneMinusCos - y * sin,
			z * y * oneMinusCos + x * sin,
			cos + z * z * oneMinusCos,
			0,
			0,
			0,
			0,
			1
		)
		return this.transform(rotationMatrix)
	}

	/**
	 * Reflect across the plane through `origin` (default origin) with the
	 * given `normal`, reversing face winding so closed solids stay
	 * outward-facing. Mirroring preserves input winding consistency; it
	 * does not repair an inconsistently wound mesh.
	 */
	mirror(normal: Vector3, origin: Vector3 = new Vector3(0, 0, 0)): Mesh {
		if (![...normal].every(Number.isFinite))
			throw new Error('Mirror normal must have finite components')
		if (![...origin].every(Number.isFinite))
			throw new Error('Mirror origin must have finite components')
		const scale = Math.max(Math.abs(normal[0]), Math.abs(normal[1]), Math.abs(normal[2]))
		if (scale === 0) throw new Error('Mirror normal must be a non-zero vector')
		const scaled = [normal[0] / scale, normal[1] / scale, normal[2] / scale]
		const length = Math.hypot(...scaled)
		const [nx, ny, nz] = scaled.map((c) => c / length)
		const vectors = this.vectors.map((v) => {
			const d = (v[0] - origin[0]) * nx + (v[1] - origin[1]) * ny + (v[2] - origin[2]) * nz
			return new Vector3(v[0] - 2 * d * nx, v[1] - 2 * d * ny, v[2] - 2 * d * nz)
		})
		const faces = this.faces.map((face) => [face[0], face[2], face[1]] as [number, number, number])
		// Preserve the reflected coordinates and face indices exactly: the
		// `Mesh` constructor's epsilon quantization can merge two reflected
		// vertices into one and then drop the triangle as degenerate.
		const result = Mesh.preservingTopology(faces, vectors)
		copyMeshSelectionMetadata(
			this,
			result,
			{ operation: 'mirror', normal: [nx, ny, nz], origin: [origin[0], origin[1], origin[2]] },
			(point) => {
				const d =
					(point[0] - origin[0]) * nx + (point[1] - origin[1]) * ny + (point[2] - origin[2]) * nz
				return [point[0] - 2 * d * nx, point[1] - 2 * d * ny, point[2] - 2 * d * nz]
			},
			true
		)
		return result
	}

	mirrorX(): Mesh {
		return this.mirror(new Vector3(1, 0, 0))
	}

	mirrorY(): Mesh {
		return this.mirror(new Vector3(0, 1, 0))
	}

	mirrorZ(): Mesh {
		return this.mirror(new Vector3(0, 0, 1))
	}

	union(...others: AMesh[]): MaybePromise<AMesh> {
		return union3(this, ...others)
	}

	subtract(other: AMesh): MaybePromise<AMesh> {
		return subtract3(this, other)
	}

	subtractFrom(other: AMesh): MaybePromise<AMesh> {
		return subtract3(other, this)
	}

	intersect(...others: AMesh[]): MaybePromise<AMesh> {
		return intersect3(this, ...others)
	}

	hull(...others: AMesh[]): MaybePromise<AMesh> {
		return hull3(this, ...others)
	}

	private combinePatternCopies(copies: AMesh[], mode: MeshPatternMode): MaybePromise<AMesh> {
		if (copies.length === 1) return this
		return mode === 'merge' ? mergeMeshCopies(copies) : union3(copies[0], ...copies.slice(1))
	}

	/**
	 * Place `count` copies at offsets `i·step` (i = 0…count−1).
	 * `count = 1` returns this mesh unchanged without a boolean.
	 * With `mode: 'merge'` copies are concatenated without booleans
	 * (intended for non-overlapping copies).
	 */
	linearArray(
		count: number,
		step: Vector3 | readonly [number, number, number],
		options?: MeshPatternOptions | MeshPatternMode
	): MaybePromise<AMesh> {
		assertPatternCount(count)
		const [sx, sy, sz] = componentsOf(step, 'step')
		const mode = patternMode(options)
		if (count === 1) return this
		const copies: AMesh[] = []
		for (let i = 0; i < count; i++)
			copies.push(i === 0 ? this : this.translate(new Vector3(i * sx, i * sy, i * sz)))
		return this.combinePatternCopies(copies, mode)
	}

	/**
	 * Place copies on a grid: every integer position within `counts`
	 * along each axis, spaced by `spacing` per axis. A count of 1
	 * along an axis produces no duplication along that axis.
	 */
	gridArray(
		counts: Vector3 | readonly [number, number, number],
		spacing: Vector3 | readonly [number, number, number],
		options?: MeshPatternOptions | MeshPatternMode
	): MaybePromise<AMesh> {
		const [cx, cy, cz] = componentsOf(counts, 'counts').map((c, i) =>
			assertPatternCount(c, `counts[${i}]`)
		) as [number, number, number]
		const [sx, sy, sz] = componentsOf(spacing, 'spacing')
		const mode = patternMode(options)
		if (cx === 1 && cy === 1 && cz === 1) return this
		const copies: AMesh[] = []
		for (let ix = 0; ix < cx; ix++)
			for (let iy = 0; iy < cy; iy++)
				for (let iz = 0; iz < cz; iz++) {
					if (ix === 0 && iy === 0 && iz === 0) copies.push(this)
					else copies.push(this.translate(new Vector3(ix * sx, iy * sy, iz * sz)))
				}
		return this.combinePatternCopies(copies, mode)
	}

	/**
	 * Rotate `count` copies around `axis` through `center`
	 * (defaults: Z axis through the origin). A full turn
	 * (default `angle = 2π`) spaces copies by `angle / count`
	 * with no duplicate at the end; an explicit partial angle
	 * spaces copies from 0 to `angle` inclusive.
	 */
	circularArray(count: number, options: CircularArrayOptions | number = {}): MaybePromise<AMesh> {
		assertPatternCount(count)
		const opts: CircularArrayOptions = typeof options === 'number' ? { angle: options } : options
		const axisValue = opts.axis ?? new Vector3(0, 0, 1)
		const centerValue = opts.center ?? new Vector3(0, 0, 0)
		const axis = componentsOf(axisValue as Vector3, 'axis')
		const center = componentsOf(centerValue as Vector3, 'center')
		const angle = opts.angle ?? 2 * Math.PI
		if (!Number.isFinite(angle)) throw new Error(`angle must be finite (got ${angle})`)
		const mode = patternMode(opts)
		if (count === 1) return this
		const isFullTurn = opts.angle === undefined || Math.abs(angle) === 2 * Math.PI
		const copies: AMesh[] = []
		for (let i = 0; i < count; i++) {
			if (i === 0) {
				copies.push(this)
				continue
			}
			const a = isFullTurn ? (i * angle) / count : (i * angle) / (count - 1)
			const negCenter = new Vector3(-center[0], -center[1], -center[2])
			const posCenter = new Vector3(center[0], center[1], center[2])
			copies.push(
				this.translate(negCenter)
					.rotate(new Vector3(axis[0], axis[1], axis[2]), a)
					.translate(posCenter)
			)
		}
		return this.combinePatternCopies(copies, mode)
	}

	/**
	 * Analyze mesh geometry for printability and statistics.
	 * Returns comprehensive stats including watertight/manifold checks,
	 * surface area, volume, and a printability assessment.
	 */
	analyze(options: AnalyzeOptions = {}): GeometryStats {
		return analyzeGeometry(this, options)
	}

	/**
	 * Run all available repair operations on this mesh.
	 * Returns a brand-new repaired Mesh (never mutates the original)
	 * and a report of what was fixed.
	 */
	repair(options: RepairOptions = {}): { repaired: AMesh; report: RepairReport } {
		return repairMesh(this, options)
	}

	/**
	 * One unit normal per face, aligned with face order and oriented by the
	 * winding. Degenerate/invalid faces and non-finite coordinates yield
	 * zero vectors (never NaN). Computed on demand, not stored — so
	 * `analyze().hasNormals` stays false.
	 */
	faceNormals(): Vector3[] {
		return faceNormals(this)
	}

	/**
	 * One area-weighted unit normal per vertex (normalized sum of incident
	 * un-normalized face crosses). Isolated vertices and zero net normals
	 * yield the zero vector. Computed on demand, not stored.
	 */
	vertexNormals(): Vector3[] {
		return vertexNormals(this)
	}

	/**
	 * Laplacian smoothing: move each vertex toward the average of its
	 * edge-connected neighbours by `factor` per iteration. Boundary
	 * vertices (incident to an edge shared by exactly one face) stay fixed
	 * unless `boundary: 'smooth'` is given. Face topology is preserved and
	 * this mesh is never mutated. See `smoothMesh` for details.
	 */
	smooth(options?: MeshSmoothOptions): Mesh {
		return smoothMesh(this, options)
	}

	/**
	 * Loop subdivision: each iteration quadruples the triangle count,
	 * preserving connectivity, closedness and boundary loops (boundary
	 * edges are simply split). Non-manifold input throws. See
	 * `subdivideMesh` for the sizing rules.
	 */
	subdivide(options?: number | MeshSubdivisionOptions): Mesh {
		return subdivideMesh(this, options)
	}

	/**
	 * Topology-preserving decimation toward `targetTriangles` by
	 * deterministic edge collapse; boundary loops are preserved exactly and
	 * decimation reports (via `decimateMeshDetailed`) when topology stops
	 * it before the target. See `decimateMesh` for details.
	 */
	decimate(options: number | MeshDecimationOptions): Mesh {
		return decimateMesh(this, options)
	}

	/**
	 * Cross-section of this mesh with the plane through `origin` (default
	 * origin) with the given `normal`: closed intersection loops as a 2D
	 * contour in a deterministic plane frame (see `sectionMesh`). Open
	 * chains from non-watertight meshes are omitted; a zero or non-finite
	 * normal, or a non-finite origin, throws.
	 */
	section(normal: Vector3, origin?: Vector3): AContour {
		return sectionMesh(this, normal, origin)
	}

	/**
	 * Orthographically project this mesh onto the plane through `origin`
	 * (default origin) with the given `normal`: the union of the projected
	 * triangles as a 2D contour in the deterministic section plane frame
	 * (see `projectMesh`). Overlapping projections produce no duplicate
	 * regions and holes in the projection appear as contour holes. A zero
	 * or non-finite normal, or a non-finite origin, throws. Returns a
	 * `MaybePromise` because contour union uses the active 2D backend.
	 */
	project(normal: Vector3, origin?: Vector3): MaybePromise<Contour> {
		return projectMesh(this, normal, origin)
	}

	/**
	 * Thicken this planar, orientable open patch to `thickness`: offset
	 * each side by half the thickness along the patch normal and stitch
	 * every boundary loop (outer and hole rims) into a closed solid (see
	 * `thickenMesh`). Non-positive/non-finite thickness, closed/non-planar/
	 * non-manifold/inconsistently oriented patches throw. Curved patches
	 * are not supported. This mesh is never mutated.
	 */
	thicken(thickness: number): Mesh {
		return thickenMesh(this, thickness)
	}

	/**
	 * Sew this open surface together with `others` (see `sewSurfaces`):
	 * coincident boundary edges are matched within the caller tolerance,
	 * subdivisions are reconciled onto one ordered seam, and the report carries
	 * gaps, overlaps and ambiguous joins. Inputs are never mutated.
	 */
	sew(others: readonly AMesh[], options?: SurfaceSewingOptions): SurfaceSewingResult {
		return sewSurfacesBase([this as unknown as Mesh, ...(others as unknown as Mesh[])], options)
	}

	/**
	 * Clip this mesh to the closed positive half-space of the plane through
	 * `origin` (default origin) with the given `normal`, keeping the side
	 * the normal points into (boundary included) and capping the cut
	 * toward the negative normal. Returns a new indexed `Mesh` sharing
	 * seam vertices between clipped and cap faces; a zero or non-finite
	 * normal, or a non-finite origin, throws.
	 */
	cutByPlane(normal: Vector3, origin?: Vector3): Mesh {
		return cutMeshByPlane(this, normal, origin)
	}

	/**
	 * Uniformly chamfer every edge of a qualifying solid (closed, manifold,
	 * planar facets, convex edges turning at least 30°; every corner joins
	 * exactly three facets — interior one-facet and straight two-facet
	 * vertices are ignored — see `chamferMesh`): each edge becomes a planar
	 * band and each corner a corner triangle. `distance` clamps to half the
	 * shortest facet edge and to the available in-plane room; 0 returns an
	 * unchanged copy; negative/non-finite sizes throw, as do non-qualifying
	 * meshes, with an error naming the unmet condition.
	 */
	chamfer(distance: number, options?: SolidChamferOptions): Mesh {
		return chamferMesh(this, distance, options)
	}

	/**
	 * Uniformly fillet every edge of a qualifying solid (same domain as
	 * `chamfer`): each edge becomes a tangent arc strip sampled into
	 * `segments` bands (default derived from `generation.grain`) and each
	 * corner a spherical patch. `radius` clamps to half the shortest facet
	 * edge and to the available in-plane room; 0 returns an unchanged copy;
	 * invalid sizes/segments throw.
	 */
	fillet(radius: SolidFilletRadiusInput, segments?: SolidFilletOptions): Mesh {
		return filletMesh(this, radius, segments)
	}

	/**
	 * Hollow this solid to a uniform wall `thickness`: keep the outer
	 * surface unchanged and append an inward-offset, reversed cavity
	 * shell, forming one closed, consistently oriented two-shell mesh
	 * whose signed volume is outer minus cavity. On planar facets the
	 * wall is exactly `thickness` perpendicular to every face, corners
	 * included; on curved tessellated walls it is facet-wise. This mesh
	 * is never mutated. Non-positive/non-finite thickness, open or
	 * non-manifold input, and thickness collapsing/inverting the cavity
	 * throw. See `shellMesh` for details. Cut drain holes afterwards
	 * with ordinary subtractions.
	 */
	shell(thickness: number): Mesh {
		return shellMesh(this, thickness)
	}

	/**
	 * Cut one dimensioned hole (see `HoleSpec`): along the inward Z of the
	 * entry frame, by `diameter`/`endDiameter`, blind by `depth` or through
	 * to the last exit, with an optional counterbore or countersink recess.
	 * Clear isolated cuts on planar faces are bridged directly without a
	 * Boolean; interacting cuts and curved entries fall back to Boolean
	 * subtraction of an equivalent cutter. Invalid dimensions, blind
	 * breakout and missed targets throw naming the feature index, and the
	 * source mesh is never mutated.
	 */
	hole(spec: HoleSpec): MaybePromise<Mesh> {
		return holesMesh(this, [spec]) as MaybePromise<Mesh>
	}

	/**
	 * Parametrically deform this solid with bend, twist and/or a custom point
	 * map in a chosen local frame over a bounded axial interval (see
	 * `deformSolidBase`). Vertices are mapped once, long edges are refined
	 * before nonlinear bend/twist, and points outside the interval carry the
	 * endpoint frames. Collapses, collisions and orientation failures omit
	 * `mesh` and report the affected faces while preserving the input.
	 */
	deform(options: SolidDeformationOptions = {}): SolidDeformationResult {
		return deformSolidBase(this, options)
	}

	/**
	 * Draft or taper selected planar walls about a neutral plane along a pull
	 * direction (see `draftMesh`). Positive `angle` (radians) tapers toward
	 * `+pull`, vertices on the neutral plane stay fixed, and incident neighbors
	 * retrim along shared edges. When displacement collapses or inverts a wall,
	 * or the selection is unresolved, the result omits `mesh` and the report
	 * identifies the offending face (`failedFace`, `failedName`).
	 */
	draft(
		selectionOrOptions: WallDraftSelection | WallDraftOptions | ComputableWallDraftOptions,
		maybeOptions?: Omit<ComputableWallDraftOptions, 'selection' | 'walls'>
	): WallDraftResult {
		const isHandle = (value: unknown): value is WallDraftHandle =>
			!!value &&
			typeof value === 'object' &&
			'kind' in (value as object) &&
			'snapshot' in (value as object)
		const first = selectionOrOptions as unknown
		if (Array.isArray(first) || isHandle(first)) {
			const options = maybeOptions as WallDraftOptions | undefined
			return draftMesh(this, {
				...(options ?? {}),
				selection: selectionOrOptions as WallDraftSelection,
			})
		}
		return draftMesh(this, selectionOrOptions as WallDraftOptions)
	}

	/**
	 * Apply a generic feature pattern to this mesh: sites may be explicit
	 * frames, curve arc-length samples or face coordinates, with orientations
	 * and stable exclusions applied before each feature runs. See
	 * `featurePatternBase` for details.
	 */
	featurePattern(
		options: FeaturePatternMethodOptions | ComputableFeaturePatternMethodOptions
	): MaybePromise<FeaturePatternResult> {
		return featurePatternBase({ ...options, host: this } as FeaturePatternOptions)
	}

	/**
	 * Locally edit only the faces affected by a feature: dependencies seed the
	 * dirty region, which expands through adjacency until the replacement patch
	 * preserves every locked boundary edge. Untouched faces, vertices and
	 * persistent selections survive. See `localMeshEditBase` for details.
	 */
	localEdit(options: Omit<LocalMeshEditOptions, 'host'>): MaybePromise<LocalMeshEditResult> {
		return localMeshEditBase({ ...options, host: this })
	}

	/** Cut a batch of dimensioned holes; see {@link AMesh.hole}. */
	holes(specs: readonly HoleSpec[]): MaybePromise<Mesh> {
		return holesMesh(this, specs) as MaybePromise<Mesh>
	}
}

export type MeshSpecification =
	| {
			faces: readonly Numbers3[]
			vectors: readonly Vector3[]
	  }
	| readonly [Vector3, Vector3, Vector3][]

export class Mesh extends AMesh {
	readonly faces: readonly Numbers3[] = []
	private readonly set = new VectorMap<Vector3>()
	constructor(faces: readonly Numbers3[], vectors: readonly Vector3[])
	constructor(spec: MeshSpecification)
	constructor(
		specs: readonly [Vector3, Vector3, Vector3][] | readonly Numbers3[] | MeshSpecification,
		vectors?: readonly Vector3[]
	) {
		super()
		if ('vectors' in specs) vectors = specs.vectors
		const faces =
			'faces' in specs ? specs.faces : (specs as [Vector3, Vector3, Vector3][] | Numbers3[])
		if (faces.length === 0) return
		if (vectors) {
			// Build old→new index mapping through the epsilon-based VectorMap.
			// `indices[i]` is the deduplicated vertex index for input `vectors[i]`.
			const indices = [] as number[]
			for (const vertice of vectors) indices.push(this.set.index(vertice))

			// Always remap face indices — the condition was previously
			// `indices.length < vectors.length` which is *always false*
			// (we push once per input vertex).  When dedup happens,
			// `this.set.size() < vectors.length` but indices.length == vectors.length,
			// so the remap was skipped and faces pointed to stale positions.
			const dedupedVertexCount = this.set.size()
			const needsRemap = dedupedVertexCount < vectors.length
			const rawFaces = needsRemap
				? (faces as Numbers3[]).map(
						(face) => face.map((i) => indices[i]) as [number, number, number]
					)
				: (faces as Numbers3[])

			this.faces = rawFaces.filter((face) => {
				const [a, b, c] = face
				if (a == null || b == null || c == null) return false
				return a !== b && b !== c && a !== c
			})
		} else
			this.faces = (faces as [Vector3, Vector3, Vector3][]).map((face) => this.set.face(...face))
		this.faces = this.faces.filter(
			(face) => face[0] !== face[1] && face[1] !== face[2] && face[2] !== face[0]
		)
	}
	get vectors() {
		return this.set.vectors
	}

	/**
	 * Build a `Mesh` holding exactly `faces`/`vectors` — same vertex count,
	 * order, indices and coordinates, with no epsilon quantization,
	 * deduplication or degenerate-face filtering. For operations (e.g.
	 * Laplacian smoothing) whose contract is unconditional topology
	 * preservation, where collapsed vertices must stay distinct indices.
	 * @internal
	 */
	static preservingTopology(faces: readonly Numbers3[], vectors: readonly Vector3[]): Mesh {
		const mesh = Object.create(Mesh.prototype) as Mesh
		const set = new VectorMap<Vector3>()
		set.adopt(vectors.map((v) => new Vector3(v[0], v[1], v[2])))
		Object.defineProperty(mesh, 'set', {
			value: set,
			enumerable: true,
			writable: true,
			configurable: true,
		})
		Object.defineProperty(mesh, 'faces', {
			value: faces.map((face) => [face[0], face[1], face[2]] as Numbers3),
			enumerable: true,
			writable: true,
			configurable: true,
		})
		return mesh
	}
}

/**
 * Mesh variant that uses typed arrays for better memory layout
 */
export class TypedMesh extends AMesh {
	private _vertices: Float32Array
	private _faces: Uint32Array

	constructor(faces: Numbers3[], vectors: Vector3[]) {
		super()

		// Convert to typed arrays
		this._vertices = new Float32Array(vectors.length * 3)
		for (let i = 0; i < vectors.length; i++) {
			this._vertices[i * 3] = vectors[i][0]
			this._vertices[i * 3 + 1] = vectors[i][1]
			this._vertices[i * 3 + 2] = vectors[i][2]
		}

		this._faces = new Uint32Array(faces.length * 3)
		for (let i = 0; i < faces.length; i++) {
			this._faces[i * 3] = faces[i][0]
			this._faces[i * 3 + 1] = faces[i][1]
			this._faces[i * 3 + 2] = faces[i][2]
		}
	}

	get faces(): readonly Numbers3[] {
		// Convert typed array back to array for compatibility
		const result: Numbers3[] = []
		for (let i = 0; i < this._faces.length; i += 3) {
			result.push([this._faces[i], this._faces[i + 1], this._faces[i + 2]])
		}
		return result
	}

	get vectors(): readonly Vector3[] {
		// Convert typed array back to array for compatibility
		const result: Vector3[] = []
		for (let i = 0; i < this._vertices.length; i += 3) {
			result.push([this._vertices[i], this._vertices[i + 1], this._vertices[i + 2]] as Vector3)
		}
		return result
	}

	/**
	 * Direct access to typed arrays for zero-copy operations
	 */
	get verticesTyped(): Float32Array {
		return this._vertices
	}

	get facesTyped(): Uint32Array {
		return this._faces
	}
}

export abstract class IntermediateMesh extends AMesh {
	protected abstract toMesh(): MeshSpecification
	private _mesh: Mesh | undefined
	get faces() {
		if (!this._mesh) this._mesh = new Mesh(this.toMesh())
		return this._mesh.faces
	}
	get vectors() {
		if (!this._mesh) this._mesh = new Mesh(this.toMesh())
		return this._mesh.vectors
	}
}

// Internal MatrixedMesh class - not exported
class MatrixedMesh extends IntermediateMesh {
	private matrix: Matrix4

	constructor(
		private readonly sourceMesh: AMesh,
		matrix: Matrix4 = new Matrix4(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1)
	) {
		super()
		this.matrix = matrix
		copyMeshSelectionMetadata(this.sourceMesh, this, { operation: 'transform' }, (point) =>
			applyMatrixToPoint(this.matrix, point)
		)
	}

	protected toMesh(): Mesh {
		// Apply matrix transformation to all vertices
		const sourceFaces = this.sourceMesh.faces
		const transformedVectors = this.sourceMesh.vectors.map((v) => this.applyMatrix(v))
		// Preserve the source topology through the transform: epsilon welding
		// would quantize transformed vertices and could merge distinct ones,
		// breaking the 1:1 face indices array copies rely on.
		const result = Mesh.preservingTopology(sourceFaces, transformedVectors)
		copyMeshSelectionMetadata(this, result, { operation: 'materialize' })
		return result
	}

	private applyMatrix(v: Vector3): Vector3 {
		const [x, y, z] = applyMatrixToPoint(this.matrix, [v[0], v[1], v[2]])
		return new Vector3(x, y, z)
	}

	// Override transformation methods to work with existing matrix
	override transform(matrix: Matrix4): AMesh {
		const combined = this.multiplyMatrix(matrix)
		const result = new MatrixedMesh(this.sourceMesh, combined)
		copyMeshSelectionMetadata(this, result, { operation: 'transform' }, (point) =>
			applyMatrixToPoint(matrix, point)
		)
		return result
	}

	private multiplyMatrix(other: Matrix4): Matrix4 {
		const result = new Matrix4(0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0)
		for (let i = 0; i < 4; i++) {
			for (let j = 0; j < 4; j++) {
				let sum = 0
				for (let k = 0; k < 4; k++) {
					sum += other.m(i, k) * this.matrix.m(k, j)
				}
				result[i * 4 + j] = sum
			}
		}
		return result
	}
}

markComputedMethod(AMesh.prototype, 'map')
markComputedMethod(AMesh.prototype, 'select', { returns: 'value' })
markComputedMethod(AMesh.prototype, 'resolveSelection', { returns: 'value' })
markComputedMethod(AMesh.prototype, 'translate')
markComputedMethod(AMesh.prototype, 'scale')
markComputedMethod(AMesh.prototype, 'bbox', { returns: 'value' })
markComputedMethod(AMesh.prototype, 'transform')
markComputedMethod(AMesh.prototype, 'rotateX')
markComputedMethod(AMesh.prototype, 'rotateY')
markComputedMethod(AMesh.prototype, 'rotateZ')
markComputedMethod(AMesh.prototype, 'rotate')
markComputedMethod(AMesh.prototype, 'mirror')
markComputedMethod(AMesh.prototype, 'mirrorX')
markComputedMethod(AMesh.prototype, 'mirrorY')
markComputedMethod(AMesh.prototype, 'mirrorZ')
markComputedMethod(AMesh.prototype, 'union')
markComputedMethod(AMesh.prototype, 'subtract')
markComputedMethod(AMesh.prototype, 'subtractFrom')
markComputedMethod(AMesh.prototype, 'intersect')
markComputedMethod(AMesh.prototype, 'hull')
markComputedMethod(AMesh.prototype, 'linearArray')
markComputedMethod(AMesh.prototype, 'gridArray')
markComputedMethod(AMesh.prototype, 'circularArray')
markComputedMethod(AMesh.prototype, 'analyze', { returns: 'value' })
markComputedMethod(AMesh.prototype, 'repair')
markComputedMethod(AMesh.prototype, 'faceNormals', { returns: 'value' })
markComputedMethod(AMesh.prototype, 'vertexNormals', { returns: 'value' })
markComputedMethod(AMesh.prototype, 'smooth')
markComputedMethod(AMesh.prototype, 'subdivide')
markComputedMethod(AMesh.prototype, 'decimate')
markComputedMethod(AMesh.prototype, 'section')
markComputedMethod(AMesh.prototype, 'project')
markComputedMethod(AMesh.prototype, 'thicken')
markComputedMethod(AMesh.prototype, 'sew')
markComputedMethod(AMesh.prototype, 'cutByPlane')
markComputedMethod(AMesh.prototype, 'chamfer')
markComputedMethod(AMesh.prototype, 'fillet', {
	optionFields: ['radiusStations', 'stations', 'edges', 'connectedTo', 'chainFrom', 'seedEdges'],
})
markComputedMethod(AMesh.prototype, 'shell')
markComputedMethod(AMesh.prototype, 'draft', {
	optionFields: ['selection', 'walls', 'pull', 'neutral', 'angle', 'tolerance'],
})
markComputedMethod(AMesh.prototype, 'hole')
markComputedMethod(AMesh.prototype, 'holes')
markComputedMethod(AMesh.prototype, 'featurePattern', {
	optionFields: ['sites', 'ids', 'exclude', 'orientation', 'tolerance', 'feature'],
})
markComputedMethod(AMesh.prototype, 'localEdit', {
	optionFields: ['dependencies', 'tolerance', 'maxExpansion', 'edit', 'rebuild', 'validate'],
})
markComputedMethod(AMesh.prototype, 'deform', {
	trackPlainOptions: true,
	optionFields: [
		'frame',
		'from',
		'to',
		'interval',
		'bendRadius',
		'bend',
		'twistAngle',
		'twist',
		'map',
		'maxEdgeLength',
		'segments',
		'tolerance',
		'validate',
	],
})

export { Mesh as MeshBase }
