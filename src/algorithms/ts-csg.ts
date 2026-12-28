import { isDegenerateTriangle } from '@tsculpt/geometry-utils'
import { Algorithms } from '@tsculpt/ts/di'
import { type AMesh, IntermediateMesh, type MeshSpecification, Vector3 } from '@tsculpt/types'
import { cleanupBooleanMesh } from './boolean-cleanup'
import jscad from './jscad'
import { readWasmBytes } from './wasm'

/**
 * Factory function type for ts-csg-wasm module initialization
 */
type CsgFactoryFunction = (init: { locateFile?: (file: string) => string }) => Promise<void>

interface CsgModule {
	csg_union(
		a_vertices: Float32Array,
		a_faces: Uint32Array,
		b_vertices: Float32Array,
		b_faces: Uint32Array
	): CsgResult
	csg_intersect(
		a_vertices: Float32Array,
		a_faces: Uint32Array,
		b_vertices: Float32Array,
		b_faces: Uint32Array
	): CsgResult
	csg_subtract(
		a_vertices: Float32Array,
		a_faces: Uint32Array,
		b_vertices: Float32Array,
		b_faces: Uint32Array
	): CsgResult
	csg_hull(vertices: Float32Array, faces: Uint32Array): CsgResult
	debug_csg_union(
		a_vertices: Float32Array,
		a_faces: Uint32Array,
		b_vertices: Float32Array,
		b_faces: Uint32Array
	): CsgDebugResult
	debug_csg_subtract(
		a_vertices: Float32Array,
		a_faces: Uint32Array,
		b_vertices: Float32Array,
		b_faces: Uint32Array
	): CsgDebugResult
}

interface CsgResult {
	vertices: Float32Array
	faces: Uint32Array
}

interface CsgDebugResult extends CsgResult {
	diagnostics: string
}

type CsgWasmModule = CsgModule & { default: CsgFactoryFunction }

let module: CsgModule = null!

/**
 * Lazy-initialize the WASM module
 */
/**
 * Cached initialization attempt. The module is initialized at most once per
 * process: concurrent and later callers share this promise (and its outcome),
 * so a successful init is never repeated and a failed init latches the fallback
 * instead of being retried on every boolean call.
 */
let initPromise: Promise<CsgModule | null> | null = null
let fallbackWarned = false

function warnFallbackOnce(error: unknown) {
	if (fallbackWarned) return
	fallbackWarned = true
	console.warn('ts-csg WASM failed to initialize; falling back to JSCAD for 3D booleans:', error)
}

/**
 * Initialize the WASM module, resolving to `null` (rather than rejecting) when
 * initialization or loading fails. Geometry computation errors are not raised
 * here — they happen later, in the boolean ops — so they are never masked as
 * initialization failures and never trigger the fallback.
 */
async function ensureInitialized(): Promise<CsgModule | null> {
	if (module) return module
	initPromise ??= initialize().then(
		(initialized) => initialized,
		(error: unknown) => {
			warnFallbackOnce(error)
			return null
		}
	)
	return initPromise
}

async function initialize(): Promise<CsgModule> {
	// Initialization/loading only (compute errors surface later, in the ops).
	// `ensureInitialized` converts this into the latched JSCAD fallback.
	const wasmModule = (await import(
		'../../public/ts-csg-wasm/ts_csg.js'
	)) as unknown as CsgWasmModule
	const initFn = wasmModule.default as CsgFactoryFunction
	if (typeof process !== 'undefined' && process.versions?.node) {
		// wasm-pack web glue resolves the .wasm via new URL(..., import.meta.url)
		// + fetch(), both unavailable/empty in the CJS CLI bundle and under
		// Node generally. Pass the bytes directly.
		await initFn({
			module_or_path: (await readWasmBytes('../../public/ts-csg-wasm/ts_csg_bg.wasm')) as never,
		} as never)
	} else {
		// wasm-pack web glue defaults to `new URL('ts_csg_bg.wasm', import.meta.url)`.
		await initFn({} as never)
	}

	module = {
		csg_union: wasmModule.csg_union,
		csg_intersect: wasmModule.csg_intersect,
		csg_subtract: wasmModule.csg_subtract,
		csg_hull: wasmModule.csg_hull,
		debug_csg_union: wasmModule.debug_csg_union,
		debug_csg_subtract: wasmModule.debug_csg_subtract,
	}

	return module
}

/**
 * Intermediate mesh wrapping a CSG result — defers conversion until needed.
 * Exposes raw flat arrays for chaining operations without round-trip conversion.
 */
class CsgResultMesh extends IntermediateMesh {
	private _cachedMesh: MeshSpecification | null = null
	private _facesCache: (readonly [number, number, number])[] | null = null
	private _vectorsCache: Vector3[] | null = null
	private _vertexCount: number

	constructor(
		private readonly _csgVertices: Float32Array,
		private readonly _csgFaces: Uint32Array
	) {
		super()
		this._vertexCount = Math.floor(_csgVertices.length / 3)
	}

	/** Direct access to raw vertices for chaining */
	get rawVertices(): Float32Array {
		return this._csgVertices
	}

	/** Direct access to raw faces for chaining */
	get rawFaces(): Uint32Array {
		return this._csgFaces
	}

	/** Serve indexed faces directly from WASM output — bypass VectorMap dedup */
	override get faces(): readonly (readonly [number, number, number])[] {
		if (!this._facesCache) {
			const fc = this._csgFaces.length / 3
			const raw: (readonly [number, number, number])[] = []
			let skipped = 0
			let maxIdx = 0
			for (let i = 0; i < fc; i++) {
				const a = this._csgFaces[i * 3]
				const b = this._csgFaces[i * 3 + 1]
				const c = this._csgFaces[i * 3 + 2]
				if (a >= this._vertexCount || b >= this._vertexCount || c >= this._vertexCount) {
					skipped++
					continue
				}
				if (a === b || b === c || a === c) {
					skipped++
					continue
				}
				if (a > maxIdx) maxIdx = a
				if (b > maxIdx) maxIdx = b
				if (c > maxIdx) maxIdx = c
				raw.push([a, b, c])
			}
			console.debug(
				'[CsgResultMesh] faces:',
				raw.length,
				'of',
				fc,
				'kept (',
				skipped,
				'skipped), max index',
				maxIdx,
				'vertexCount',
				this._vertexCount
			)
			this._facesCache = raw
		}
		return this._facesCache
	}

	/** Serve vertex array directly from WASM output — bypass VectorMap dedup */
	override get vectors(): Vector3[] {
		if (!this._vectorsCache) {
			const vc = this._vertexCount
			const raw: Vector3[] = []
			for (let i = 0; i < vc; i++) {
				raw.push(
					new Vector3(
						this._csgVertices[i * 3],
						this._csgVertices[i * 3 + 1],
						this._csgVertices[i * 3 + 2]
					)
				)
			}
			console.debug('[CsgResultMesh] vectors:', raw.length)
			this._vectorsCache = raw
		}
		return this._vectorsCache
	}

	protected toMesh(): MeshSpecification {
		if (this._cachedMesh) return this._cachedMesh

		const vertexCount = this._csgVertices.length / 3
		const faceCount = this._csgFaces.length / 3

		const vectors: Vector3[] = []
		for (let i = 0; i < vertexCount; i++) {
			vectors.push(
				new Vector3(
					this._csgVertices[i * 3],
					this._csgVertices[i * 3 + 1],
					this._csgVertices[i * 3 + 2]
				)
			)
		}

		const faceTriples: [Vector3, Vector3, Vector3][] = []
		for (let i = 0; i < faceCount; i++) {
			const a = this._csgFaces[i * 3]
			const b = this._csgFaces[i * 3 + 1]
			const c = this._csgFaces[i * 3 + 2]

			if (a < vertexCount && b < vertexCount && c < vertexCount) {
				faceTriples.push([vectors[a], vectors[b], vectors[c]])
			}
		}

		this._cachedMesh = faceTriples
		return this._cachedMesh
	}
}

/**
 * Drop degenerate (zero-area) faces from a CSG result before it becomes a
 * mesh. Uses the same scale-independent collinearity test as mesh repair
 * (`removeDegenerateFaces`) so boolean output and repair agree on what is
 * degenerate; faces with invalid or repeated indices are dropped too.
 */
function withoutDegenerateFaces(vertices: Float32Array, faces: Uint32Array): Uint32Array {
	const vertexCount = Math.floor(vertices.length / 3)
	const faceCount = Math.floor(faces.length / 3)
	let degenerate = 0
	const kept: number[] = []
	for (let i = 0; i < faceCount; i++) {
		const a = faces[i * 3]
		const b = faces[i * 3 + 1]
		const c = faces[i * 3 + 2]
		if (a >= vertexCount || b >= vertexCount || c >= vertexCount || a === b || b === c || a === c) {
			degenerate++
			continue
		}
		if (
			isDegenerateTriangle(
				vertices[a * 3],
				vertices[a * 3 + 1],
				vertices[a * 3 + 2],
				vertices[b * 3],
				vertices[b * 3 + 1],
				vertices[b * 3 + 2],
				vertices[c * 3],
				vertices[c * 3 + 1],
				vertices[c * 3 + 2]
			)
		) {
			degenerate++
			continue
		}
		kept.push(a, b, c)
	}
	if (degenerate > 0 && (globalThis as any).__TSCULPT_CSG_DEBUG) {
		console.debug(`[ts-csg] dropped ${degenerate} degenerate face(s) from boolean result`)
	}
	return degenerate === 0 ? faces : new Uint32Array(kept)
}

/**
 * Wrap raw CSG arrays in a result mesh.
 *
 * Boolean results run the full post-boolean cleanup pass (degenerate-face
 * removal, scale-aware vertex welding, T-junction/split-edge elimination,
 * guarded coplanar merging and orientation repair — see
 * `boolean-cleanup.ts`) so closed-solid booleans are printable out of the
 * box. Hulls keep the lighter degenerate-only cleaning. When counts remain
 * unresolved after cleanup (e.g. malformed/open operands), a diagnostic
 * naming them is logged and the mesh is returned without throwing, so
 * callers can inspect it with `analyze()`.
 */
function toResultMesh(
	vertices: Float32Array,
	faces: Uint32Array,
	operation = 'boolean'
): CsgResultMesh {
	if (operation === 'hull') {
		return new CsgResultMesh(vertices, withoutDegenerateFaces(vertices, faces))
	}
	const cleaned = cleanupBooleanMesh(vertices, faces)
	const { counts } = cleaned
	if (
		counts.boundaryEdges > 0 ||
		counts.nonManifoldEdges > 0 ||
		counts.inconsistentOrientationEdges > 0 ||
		counts.degenerateFaces > 0
	) {
		console.warn(
			`[ts-csg] ${operation} result has unresolved counts after cleanup: boundaryEdges=${counts.boundaryEdges} nonManifoldEdges=${counts.nonManifoldEdges} inconsistentOrientationEdges=${counts.inconsistentOrientationEdges} degenerateFaces=${counts.degenerateFaces}; returning the mesh without throwing — inspect it with analyze()`
		)
	} else if ((globalThis as any).__TSCULPT_CSG_DEBUG) {
		console.debug(
			`[ts-csg] ${operation} cleanup: dropped=${cleaned.droppedFaces} welded=${cleaned.weldedVertices} ` +
				`split=${cleaned.splitFaces} merged=${cleaned.mergedFaces} faces=${counts.faceCount}`
		)
	}
	return new CsgResultMesh(cleaned.vertices, cleaned.faces)
}

/**
 * Convert AMesh to flat arrays for WASM
 */
function ameshToArrays(mesh: AMesh): {
	vertices: Float32Array
	faces: Uint32Array
} {
	if (mesh instanceof CsgResultMesh) {
		if ((globalThis as any).__TSCULPT_CSG_DEBUG) {
			console.debug(
				'[ts-csg] ameshToArrays fast path: CsgResultMesh with',
				mesh.rawFaces.length / 3,
				'faces'
			)
		}
		return {
			vertices: mesh.rawVertices,
			faces: mesh.rawFaces,
		}
	}

	const vertexMap = new Map<string, number>()
	const vertices: number[] = []
	const faces: number[] = []

	let vertexIndex = 0
	for (const face of mesh.verticed) {
		const faceIndices: number[] = []

		for (const vertex of face) {
			const key = `${vertex.x},${vertex.y},${vertex.z}`
			let index = vertexMap.get(key)

			if (index === undefined) {
				index = vertexIndex++
				vertexMap.set(key, index)
				vertices.push(vertex.x, vertex.y, vertex.z)
			}

			faceIndices.push(index)
		}

		faces.push(...faceIndices)
	}

	return {
		vertices: new Float32Array(vertices),
		faces: new Uint32Array(faces),
	}
}

/**
 * Perform a pairwise boolean reduction over an array of meshes
 */
async function booleanReduce(
	meshes: AMesh[],
	op: (
		a: Float32Array,
		aF: Uint32Array,
		b: Float32Array,
		bF: Uint32Array
	) => { vertices: Float32Array; faces: Uint32Array }
): Promise<AMesh> {
	if (meshes.length === 0) {
		throw new Error('At least one mesh required')
	}
	if (meshes.length === 1) {
		return meshes[0]
	}

	let result = ameshToArrays(meshes[0])

	for (let i = 1; i < meshes.length; i++) {
		const next = ameshToArrays(meshes[i])
		result = op(result.vertices, result.faces, next.vertices, next.faces)
	}

	return toResultMesh(result.vertices, result.faces)
}

// ── DI algorithm implementations ──
//
// Explicit backend dispatch: the registered ts-csg service prefers the WASM
// module (selected first by `RUNTIME_ALGORITHMS`), and falls back to JSCAD
// only when WASM initialization/loading failed (`ensureInitialized` resolved
// `null`). Errors thrown by the WASM ops themselves are geometry computation
// errors: they propagate to the caller and never reroute to JSCAD.

/**
 * Run a JSCAD fallback result through the same cleanup + unresolved-count
 * diagnostic as a WASM boolean result, so the printable-output guarantee is
 * not silently void on the fallback backend. Non-mesh results (no
 * faces/vectors arrays) pass through untouched.
 */
async function cleanupFallbackResult(result: unknown, operation: string): Promise<AMesh> {
	const candidate = result as { faces?: unknown; vectors?: unknown }
	if (!Array.isArray(candidate.faces) || !Array.isArray(candidate.vectors)) {
		return result as AMesh
	}
	const { vertices, faces } = ameshToArrays(result as AMesh)
	return toResultMesh(vertices, faces, operation)
}

async function union3(mesh1: AMesh, ...meshes: AMesh[]): Promise<AMesh> {
	const mod = await ensureInitialized()
	if (mod === null)
		return cleanupFallbackResult(await jscad.union3(mesh1, ...meshes), 'union (JSCAD fallback)')
	return booleanReduce([mesh1, ...meshes], mod.csg_union)
}

async function intersect3(mesh1: AMesh, ...meshes: AMesh[]): Promise<AMesh> {
	const mod = await ensureInitialized()
	if (mod === null)
		return cleanupFallbackResult(
			await jscad.intersect3(mesh1, ...meshes),
			'intersect (JSCAD fallback)'
		)
	return booleanReduce([mesh1, ...meshes], mod.csg_intersect)
}

/**
 * Invocation counter for the raw general subtraction path below. Test
 * support (the frozen coat-rack reference) asserts this increments so the
 * recorded baseline provably runs general CSG, never a future shortcut.
 */
export const generalSubtractStats = { calls: 0 }

/**
 * Raw general ts-csg subtraction: always the full WASM `csg_subtract`
 * kernel (JSCAD only on WASM init failure, as in `subtract3`). This is the
 * direct route to general CSG kept separate from `subtract3` so that a
 * future accelerated dispatch in `subtract3` (e.g. accelerate-planar-
 * boolean-cuts intercepting verified box truncations) cannot silently mask
 * baselines that bind to this entry point instead of `subtract3`/mesh
 * `.subtract()`.
 */
async function generalSubtract3(mesh1: AMesh, mesh2: AMesh): Promise<AMesh> {
	generalSubtractStats.calls++
	const mod = await ensureInitialized()
	if (mod === null)
		return cleanupFallbackResult(await jscad.subtract3(mesh1, mesh2), 'subtract (JSCAD fallback)')
	const a = ameshToArrays(mesh1)
	const b = ameshToArrays(mesh2)
	// WASM getters clone the full arrays on every read. Snapshot once before validation.
	const { vertices, faces } = mod.csg_subtract(a.vertices, a.faces, b.vertices, b.faces)

	// Immediate validation: check face indices vs vertex count
	const vc = vertices.length / 3
	const fc = faces.length / 3
	let oobFaces = 0
	let firstOOB = -1
	for (let i = 0; i < fc; i++) {
		const fa = faces[i * 3]
		const fb = faces[i * 3 + 1]
		const fci = faces[i * 3 + 2]
		if (fa >= vc || fb >= vc || fci >= vc) {
			oobFaces++
			if (firstOOB < 0) firstOOB = i
		}
	}
	if (oobFaces > 0) {
		console.error(
			`[ts-csg] subtract OOB: ${oobFaces}/${fc} faces reference indices >= ${vc} vertices. First at face ${firstOOB}: [${faces[firstOOB * 3]}, ${faces[firstOOB * 3 + 1]}, ${faces[firstOOB * 3 + 2]}]`
		)
	}

	return toResultMesh(vertices, faces)
}

/**
 * Invocation counters for the accelerated planar-box subtraction dispatch
 * in `subtract3` (accelerate-planar-boolean-cuts). `accelerated` counts
 * subtractions proven equivalent to a single capped plane cut;
 * `fallbacks` counts proven-looking cuts rejected by the post-cut
 * closed-topology check and routed to general CSG instead.
 */
export const planarSubtractStats = { accelerated: 0, fallbacks: 0 }

/**
 * Recognize a subtraction `operand − cutter` that is provably a single
 * plane cut. Conservative by construction (design of
 * accelerate-planar-boolean-cuts):
 *
 * - the cutter must be a verified axis-aligned solid box — exactly eight
 *   used vertices forming the full Cartesian product of two values per
 *   axis, twelve consistently oriented triangles (every undirected edge
 *   twice, in opposite directions) and positive signed volume. Bounds
 *   alone never suffice, so an impostor with box bounds is rejected;
 * - exactly one cutter face may cross the operand, transversely: the
 *   operand strictly spans that face's plane and no operand vertex lies
 *   within tolerance of it (no coplanar/ambiguous contact);
 * - the other five faces strictly clear the operand's bounds, so for every
 *   point of the operand the other five box inequalities are redundant
 *   and `operand ∩ cutter` is exactly the operand clipped by the single
 *   crossing face's half-space.
 *
 * Returns the retaining-half-space normal/origin for `cutByPlane`, or
 * `null` whenever equivalence cannot be proven (caller uses general CSG).
 */
function recognizeSpanningBoxCut(
	operand: AMesh,
	cutter: AMesh
): { normal: Vector3; origin: Vector3 } | null {
	try {
		const cutterFaces = cutter.faces
		const cutterVectors = cutter.vectors
		const operandFaces = operand.faces
		const operandVectors = operand.vectors
		if (
			!Array.isArray(cutterFaces) ||
			!Array.isArray(cutterVectors) ||
			!Array.isArray(operandFaces) ||
			!Array.isArray(operandVectors) ||
			cutterFaces.length === 0 ||
			operandFaces.length === 0
		)
			return null

		const wellFormed = (
			faces: readonly (readonly number[])[],
			vectors: readonly Vector3[]
		): boolean =>
			faces.every(
				(face) =>
					Array.isArray(face) &&
					face.length === 3 &&
					face.every((i) => Number.isInteger(i) && i >= 0 && i < vectors.length) &&
					face[0] !== face[1] &&
					face[1] !== face[2] &&
					face[0] !== face[2]
			) &&
			vectors.every((p) => Number.isFinite(p[0]) && Number.isFinite(p[1]) && Number.isFinite(p[2]))
		if (!wellFormed(cutterFaces, cutterVectors) || !wellFormed(operandFaces, operandVectors))
			return null

		// Cutter must be a closed, consistently oriented 12-triangle box.
		if (cutterFaces.length !== 12) return null
		const used = new Set<number>()
		const undirected = new Map<string, number>()
		const directed = new Map<string, number>()
		let volume6 = 0
		for (const face of cutterFaces) {
			for (const i of face) used.add(i)
			for (let e = 0; e < 3; e++) {
				const a = face[e]
				const b = face[(e + 1) % 3]
				const ukey = a < b ? `${a}:${b}` : `${b}:${a}`
				undirected.set(ukey, (undirected.get(ukey) ?? 0) + 1)
				const dkey = `${a}->${b}`
				directed.set(dkey, (directed.get(dkey) ?? 0) + 1)
			}
			const [pa, pb, pc] = face.map((i: number) => cutterVectors[i])
			volume6 +=
				pa[0] * (pb[1] * pc[2] - pb[2] * pc[1]) +
				pa[1] * (pb[2] * pc[0] - pb[0] * pc[2]) +
				pa[2] * (pb[0] * pc[1] - pb[1] * pc[0])
		}
		if (!(volume6 > 0)) return null
		if ([...undirected.values()].some((c) => c !== 2)) return null
		for (const [key, count] of directed) {
			const [a, b] = key.split('->')
			if (count !== 1 || directed.get(`${b}->${a}`) !== 1) return null
		}

		// Exactly the eight corners of an axis-aligned box.
		const points = [...used].map((i) => cutterVectors[i])
		const distinctByAxis: number[][] = [[], [], []]
		for (let axis = 0; axis < 3; axis++) {
			const values = [...new Set(points.map((p) => p[axis]))].sort((x, y) => x - y)
			if (values.length !== 2) return null
			distinctByAxis[axis] = values
		}
		if (points.length !== 8) return null
		const cornerKeys = new Set(points.map((p) => `${p[0]},${p[1]},${p[2]}`))
		if (cornerKeys.size !== 8) return null
		for (const x of distinctByAxis[0])
			for (const y of distinctByAxis[1])
				for (const z of distinctByAxis[2]) if (!cornerKeys.has(`${x},${y},${z}`)) return null

		const cutterMin = distinctByAxis.map((v) => v[0])
		const cutterMax = distinctByAxis.map((v) => v[1])
		// Every triangle must lie in one of the six box face planes. Corner
		// and edge counts alone admit flipped-edge impostors (a box-edge
		// pair re-triangulated across the corner through the interior),
		// whose triangles span faces and whose enclosed solid is not the
		// box — those must fall back to general CSG.
		const cutterDiagonal = Math.hypot(
			cutterMax[0] - cutterMin[0],
			cutterMax[1] - cutterMin[1],
			cutterMax[2] - cutterMin[2]
		)
		const faceTol = Math.max(cutterDiagonal, 1) * 1e-9
		for (const face of cutterFaces) {
			const tri = face.map((i: number) => cutterVectors[i])
			const onFacePlane = [0, 1, 2].some(
				(axis) =>
					tri.every((p: Vector3) => Math.abs(p[axis] - cutterMin[axis]) <= faceTol) ||
					tri.every((p: Vector3) => Math.abs(p[axis] - cutterMax[axis]) <= faceTol)
			)
			if (!onFacePlane) return null
		}
		const operandUsed = new Set<number>()
		for (const face of operandFaces) for (const i of face) operandUsed.add(i)
		const operandPoints = [...operandUsed].map((i) => operandVectors[i])
		if (operandPoints.length === 0) return null
		const operandMin = [0, 1, 2].map((axis) => Math.min(...operandPoints.map((p) => p[axis])))
		const operandMax = [0, 1, 2].map((axis) => Math.max(...operandPoints.map((p) => p[axis])))
		const diagonal = Math.hypot(
			operandMax[0] - operandMin[0],
			operandMax[1] - operandMin[1],
			operandMax[2] - operandMin[2],
			cutterMax[0] - cutterMin[0],
			cutterMax[1] - cutterMin[1],
			cutterMax[2] - cutterMin[2]
		)
		const eps = Math.max(diagonal, 1) * 1e-9

		for (let axis = 0; axis < 3; axis++) {
			for (const side of ['hi', 'lo'] as const) {
				const cutValue = side === 'hi' ? cutterMax[axis] : cutterMin[axis]
				// Transverse crossing: operand strictly spans the plane and
				// no vertex is within tolerance of it.
				if (!(operandMin[axis] < cutValue - eps && cutValue + eps < operandMax[axis])) continue
				if (operandPoints.some((p) => Math.abs(p[axis] - cutValue) <= eps)) continue
				// The other five faces strictly clear the operand bounds.
				let clears = true
				for (let other = 0; other < 3; other++) {
					if (other !== axis) {
						if (
							!(
								cutterMin[other] <= operandMin[other] - eps &&
								cutterMax[other] >= operandMax[other] + eps
							)
						)
							clears = false
					} else if (side === 'hi') {
						if (!(cutterMin[axis] <= operandMin[axis] - eps)) clears = false
					} else if (!(cutterMax[axis] >= operandMax[axis] + eps)) clears = false
				}
				if (!clears) continue
				const sign = side === 'hi' ? 1 : -1
				const normalComponents: [number, number, number] = [0, 0, 0]
				normalComponents[axis] = sign
				const originComponents: [number, number, number] = [0, 0, 0]
				originComponents[axis] = cutValue
				return {
					normal: new Vector3(...normalComponents),
					origin: new Vector3(...originComponents),
				}
			}
		}
		return null
	} catch {
		return null
	}
}

/** Every undirected edge exactly twice, traversed in opposite directions. */
function isClosedOrientedFaces(faces: readonly (readonly number[])[]): boolean {
	if (faces.length === 0) return false
	const undirected = new Map<string, number>()
	const directed = new Set<string>()
	for (const face of faces) {
		if (!face.every((i) => Number.isInteger(i) && i >= 0)) return false
		for (let e = 0; e < 3; e++) {
			const a = face[e]
			const b = face[(e + 1) % 3]
			if (a === b) return false
			const ukey = a < b ? `${a}:${b}` : `${b}:${a}`
			undirected.set(ukey, (undirected.get(ukey) ?? 0) + 1)
			const dkey = `${a}->${b}`
			if (directed.has(dkey)) return false
			directed.add(dkey)
		}
	}
	return [...undirected.values()].every((c) => c === 2)
}

async function subtract3(mesh1: AMesh, mesh2: AMesh): Promise<AMesh> {
	// Accelerated planar dispatch: only for a subtraction proven equivalent
	// to one capped plane cut (see recognizeSpanningBoxCut). Operand order
	// is preserved (mesh1 − mesh2, cut on mesh1) and anything unproven —
	// partial coverage, ambiguous/coplanar contact, impostor boxes, or a
	// cut whose cap fails the closed-topology check — falls through to the
	// general kernel unchanged.
	const proven = recognizeSpanningBoxCut(mesh1, mesh2)
	if (proven) {
		const cut = mesh1.cutByPlane(proven.normal, proven.origin)
		if (isClosedOrientedFaces(cut.faces)) {
			planarSubtractStats.accelerated++
			return cut
		}
		planarSubtractStats.fallbacks++
	}
	return generalSubtract3(mesh1, mesh2)
}

async function hull3(mesh1: AMesh, ...meshes: AMesh[]): Promise<AMesh> {
	const mod = await ensureInitialized()
	if (mod === null) return cleanupFallbackResult(await jscad.hull3(mesh1, ...meshes), 'hull')

	// The hull depends only on vertex coordinates, so gather every mesh's
	// transformed vertices directly and call csg_hull once — no boolean
	// union first. The faces argument is retained for ABI compatibility;
	// Rust ignores it, so pass a correctly typed empty array.
	const perMesh = [mesh1, ...meshes].map((m) => ameshToArrays(m).vertices)
	const total = perMesh.reduce((sum, v) => sum + v.length, 0)
	const allVertices = new Float32Array(total)
	let offset = 0
	for (const v of perMesh) {
		allVertices.set(v, offset)
		offset += v.length
	}
	const result = mod.csg_hull(allVertices, new Uint32Array(0))
	return toResultMesh(result.vertices, result.faces, 'hull')
}

// Pre-initialize on module load (non-blocking). Initialization is cached, so
// this attempt is also the one every boolean call shares: on failure it
// latches the one-time warning and the JSCAD fallback instead of retrying.
void ensureInitialized()

export default {
	union3,
	intersect3,
	subtract3,
	hull3,
} satisfies Partial<Algorithms>

// Explicit raw/general subtraction entry point (see generalSubtract3):
// deliberately NOT part of the registered `subtract3` dispatch, so test
// baselines can bind to the general kernel even if `subtract3` later gains
// an accelerated planar-cut shortcut.
export { generalSubtract3 }
