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
	/**
	 * Packed production entry: one compute call resolves a whole union,
	 * intersection or subtraction over all operands and returns a handle whose
	 * buffers are moved out once with `take_*` and released with `free()`.
	 */
	csg_reduce(
		positions: Float32Array,
		indices: Uint32Array,
		operand_offsets: Uint32Array,
		operation: number
	): CsgReductionResult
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

/**
 * Result handle of the packed production entry. Each `take_*` moves its value
 * out of WASM exactly once (a second call returns an empty value) and `free()`
 * releases the handle.
 */
interface CsgReductionResult {
	take_diagnostics(): string
	take_vertices(): Float32Array
	take_faces(): Uint32Array
	free(): void
}

/** Compact JSON diagnostics of the packed production entry. */
interface ReductionDiagnostics {
	operation: string
	strategy: string
	peakTriangles: number
	bspTruncations: number
	stepTriangles: number[]
	finalTriangles: number
	area: number
	signedVolume: number
	bounds: { min: [number, number, number]; max: [number, number, number] } | null
	defects: {
		degenerateFaces: number
		duplicateFaces: number
		boundaryEdges: number
		nonManifoldEdges: number
		orientationEdges: number
	}
	repair: {
		passes: number
		weldedVertices: number
		removedDuplicateFaces: number
		simplifiedFaces: number
		rejections: [string, string][]
	}
}

/** Operation codes of `csg_reduce` in `crates/ts-csg/src/reduction.rs`. */
const OPERATION = { union: 0, intersect: 1, subtract: 2 } as const
type BooleanOperation = keyof typeof OPERATION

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
		csg_reduce: wasmModule.csg_reduce,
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
 * Wrap raw CSG arrays in a result mesh for the TypeScript-owned paths.
 *
 * WASM boolean results are cleaned and validated in Rust (`csg_reduce`) and
 * reach `CsgResultMesh` directly — see `reductionResultMesh`. This helper
 * remains for the JSCAD fallback (no WASM available) and for `hull3`, where
 * Rust returns the hull and only degenerate faces are filtered here. Boolean
 * fallback results run the full post-boolean TypeScript cleanup pass
 * (degenerate-face removal, scale-aware vertex welding, T-junction/split-edge
 * elimination, guarded coplanar merging and orientation repair — see
 * `boolean-cleanup.ts`). When counts remain unresolved after cleanup (e.g.
 * malformed/open operands), a diagnostic naming them is logged and the mesh is
 * returned without throwing, so callers can inspect it with `analyze()`.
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
 * Pack operand meshes into the contiguous buffers of the `csg_reduce` entry:
 * concatenated XYZ positions, triangle indices rebased per operand, and
 * `operand_count + 1` triangle offsets. The kernel validates every span and
 * index; nothing is copied in or out of WASM beyond these operands and the
 * final result.
 */
function packOperands(meshes: readonly AMesh[]): {
	positions: Float32Array
	indices: Uint32Array
	offsets: Uint32Array
} {
	const arrays = meshes.map((mesh) => ameshToArrays(mesh))
	let vertexTotal = 0
	let indexTotal = 0
	for (const { vertices, faces } of arrays) {
		vertexTotal += Math.floor(vertices.length / 3)
		indexTotal += faces.length
	}
	const positions = new Float32Array(vertexTotal * 3)
	const indices = new Uint32Array(indexTotal)
	const offsets = new Uint32Array(arrays.length + 1)
	let vertexBase = 0
	let indexBase = 0
	for (const [position, { vertices, faces }] of arrays.entries()) {
		positions.set(vertices, vertexBase * 3)
		for (let i = 0; i < faces.length; i++) {
			indices[indexBase + i] = faces[i] + vertexBase
		}
		vertexBase += Math.floor(vertices.length / 3)
		indexBase += faces.length
		offsets[position + 1] = indexBase / 3
	}
	return { positions, indices, offsets }
}

/**
 * Read a production result handle exactly once per buffer, release it, and
 * report its diagnostics.
 *
 * The packed entry owns reduction, welding, repair, simplification and
 * validation in Rust: its result is final, and no TypeScript cleanup or
 * pairwise recomputation runs. A truncated BSP result is rejected (a closed
 * mesh with dropped subtrees can still bound the wrong solid). Unresolved
 * defect counts are reported and the mesh is returned for inspection without
 * throwing, as the public diagnostics contract requires.
 */
function takeReductionResult(
	result: CsgReductionResult,
	operation: BooleanOperation
): { vertices: Float32Array; faces: Uint32Array; diagnostics: ReductionDiagnostics } {
	let diagnosticsText: string
	let vertices: Float32Array
	let faces: Uint32Array
	try {
		diagnosticsText = result.take_diagnostics()
		vertices = result.take_vertices()
		faces = result.take_faces()
	} finally {
		result.free()
	}
	const diagnostics = JSON.parse(diagnosticsText) as ReductionDiagnostics
	const { defects, bspTruncations } = diagnostics
	if (bspTruncations > 0) {
		throw new Error(
			`[ts-csg] ${operation} aborted: BSP depth cap truncated ${bspTruncations} subtree(s); result rejected`
		)
	}
	const defectFree =
		defects.boundaryEdges === 0 &&
		defects.nonManifoldEdges === 0 &&
		defects.orientationEdges === 0 &&
		defects.degenerateFaces === 0 &&
		defects.duplicateFaces === 0
	if (defectFree) {
		if ((globalThis as any).__TSCULPT_CSG_DEBUG) {
			console.debug(
				`[ts-csg] ${operation} Rust cleanup: defects clear, faces=${diagnostics.finalTriangles} ` +
					`strategy=${diagnostics.strategy} peak=${diagnostics.peakTriangles}`
			)
		}
	} else {
		console.warn(
			`[ts-csg] ${operation} Rust cleanup left unresolved defects: boundaryEdges=${defects.boundaryEdges} nonManifoldEdges=${defects.nonManifoldEdges} orientationEdges=${defects.orientationEdges} degenerateFaces=${defects.degenerateFaces} duplicateFaces=${defects.duplicateFaces}; returning mesh with unresolved counts after cleanup`
		)
	}
	return { vertices, faces, diagnostics }
}

/**
 * Resolve one multi-operand boolean through the packed production entry: all
 * operands are packed once, a single compute call runs the whole reduction,
 * topology, cleanup, simplification and validation in Rust, and only the
 * final mesh buffers cross back. A single mesh is returned unchanged (public
 * identity behavior).
 */
async function booleanReduce(
	meshes: AMesh[],
	operation: BooleanOperation,
	mod: CsgModule
): Promise<AMesh> {
	if (meshes.length === 0) {
		throw new Error('At least one mesh required')
	}
	if (meshes.length === 1) {
		return meshes[0]
	}
	const { positions, indices, offsets } = packOperands(meshes)
	const reduction = mod.csg_reduce(positions, indices, offsets, OPERATION[operation])
	const output = takeReductionResult(reduction, operation)
	return new CsgResultMesh(output.vertices, output.faces)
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
	return booleanReduce([mesh1, ...meshes], 'union', mod)
}

async function intersect3(mesh1: AMesh, ...meshes: AMesh[]): Promise<AMesh> {
	const mod = await ensureInitialized()
	if (mod === null)
		return cleanupFallbackResult(
			await jscad.intersect3(mesh1, ...meshes),
			'intersect (JSCAD fallback)'
		)
	return booleanReduce([mesh1, ...meshes], 'intersect', mod)
}

/**
 * Invocation counter for the raw general subtraction path below. Test
 * support (the frozen coat-rack reference) asserts this increments so the
 * recorded baseline provably runs general CSG, never a future shortcut.
 */
export const generalSubtractStats = { calls: 0 }

/**
 * Raw general ts-csg subtraction: always the full WASM general subtraction
 * through the packed `csg_reduce` entry (JSCAD only on WASM init failure, as
 * in `subtract3`). This is the direct route to general CSG kept separate from
 * `subtract3` so that the accelerated planar dispatch cannot silently mask
 * baselines that bind to this entry point instead of `subtract3`/mesh
 * `.subtract()`. Operand order is preserved; the packed entry validates every
 * span and index before indexing and owns the cleanup and validation in Rust.
 */
async function generalSubtract3(mesh1: AMesh, mesh2: AMesh): Promise<AMesh> {
	generalSubtractStats.calls++
	const mod = await ensureInitialized()
	if (mod === null)
		return cleanupFallbackResult(await jscad.subtract3(mesh1, mesh2), 'subtract (JSCAD fallback)')
	return booleanReduce([mesh1, mesh2], 'subtract', mod)
}

/**
 * Diagnostic counter for subtractions whose operands satisfy the strict
 * spanning-box-cut proof. The computation itself is always the single packed
 * `csg_reduce` call; Rust `csg_difference` owns planar truncation acceleration
 * for convex single-crossing-plane cutters.
 */
export const planarSubtractStats = { accelerated: 0 }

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
 * The result classifies the diagnostic counter only: `subtract3` always runs
 * the subtraction in its single packed Rust call, where `csg_difference`
 * performs the planar truncation when equivalent. Returns the retaining
 * half-space record, or `null` when strict equivalence is not proven.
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

async function subtract3(mesh1: AMesh, mesh2: AMesh): Promise<AMesh> {
	// Every subtraction — including a proven spanning-box cut — is one packed
	// compute call. The strict proof below only classifies the diagnostic
	// counter; Rust `csg_difference` performs the planar truncation itself
	// when the cutter is a convex single-crossing plane and falls back to the
	// general kernel inside the same call otherwise.
	const mod = await ensureInitialized()
	if (mod === null)
		return cleanupFallbackResult(await jscad.subtract3(mesh1, mesh2), 'subtract (JSCAD fallback)')
	if (recognizeSpanningBoxCut(mesh1, mesh2)) {
		planarSubtractStats.accelerated++
	} else {
		generalSubtractStats.calls++
	}
	return booleanReduce([mesh1, mesh2], 'subtract', mod)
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
