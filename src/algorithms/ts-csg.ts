import { Algorithms } from '@tsculpt/ts/di'
import { type AMesh, IntermediateMesh, type MeshSpecification, Vector3 } from '@tsculpt/types'
import jscad from './jscad'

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
	console.warn(
		'ts-csg WASM failed to initialize; falling back to JSCAD for 3D booleans:',
		error
	)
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
	try {
		const wasmModule = (await import('ts-csg-wasm')) as unknown as CsgWasmModule
		const initFn = wasmModule.default as CsgFactoryFunction
		if (typeof process !== 'undefined' && process.versions?.node) {
			// wasm-pack web glue resolves the .wasm via new URL(..., import.meta.url)
			// + fetch(), both unavailable/empty in the CJS CLI bundle and under
			// Node generally. Pass the bytes directly.
			const { readFileSync } = await import('node:fs')
			const { createRequire } = await import('node:module')
			const req =
				(globalThis as any).require ??
				createRequire(
					typeof __filename !== 'undefined' ? __filename : new URL(import.meta.url).pathname
				)
			const bytes = readFileSync(req.resolve('ts-csg-wasm/ts_csg_bg.wasm'))
			await initFn({
				module_or_path: bytes.buffer.slice(
					bytes.byteOffset,
					bytes.byteOffset + bytes.byteLength
				) as ArrayBuffer,
			} as never)
		} else {
			await initFn({
				locateFile: () => 'ts-csg-wasm/ts_csg_bg.wasm',
			})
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
	} catch (error) {
		// Initialization/loading only (compute errors surface later, in the ops).
		// `ensureInitialized` converts this into the latched JSCAD fallback.
		throw error
	}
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

	return new CsgResultMesh(result.vertices, result.faces)
}

// ── DI algorithm implementations ──
//
// Explicit backend dispatch: the registered ts-csg service prefers the WASM
// module (selected first by `RUNTIME_ALGORITHMS`), and falls back to JSCAD
// only when WASM initialization/loading failed (`ensureInitialized` resolved
// `null`). Errors thrown by the WASM ops themselves are geometry computation
// errors: they propagate to the caller and never reroute to JSCAD.

async function union3(mesh1: AMesh, ...meshes: AMesh[]): Promise<AMesh> {
	const mod = await ensureInitialized()
	if (mod === null) return jscad.union3(mesh1, ...meshes)
	return booleanReduce([mesh1, ...meshes], mod.csg_union)
}

async function intersect3(mesh1: AMesh, ...meshes: AMesh[]): Promise<AMesh> {
	const mod = await ensureInitialized()
	if (mod === null) return jscad.intersect3(mesh1, ...meshes)
	return booleanReduce([mesh1, ...meshes], mod.csg_intersect)
}

async function subtract3(mesh1: AMesh, mesh2: AMesh): Promise<AMesh> {
	const mod = await ensureInitialized()
	if (mod === null) return jscad.subtract3(mesh1, mesh2)
	const a = ameshToArrays(mesh1)
	const b = ameshToArrays(mesh2)
	const result = mod.csg_subtract(a.vertices, a.faces, b.vertices, b.faces)

	// Immediate validation: check face indices vs vertex count
	const vc = result.vertices.length / 3
	const fc = result.faces.length / 3
	let oobFaces = 0
	let firstOOB = -1
	for (let i = 0; i < fc; i++) {
		const fa = result.faces[i * 3]
		const fb = result.faces[i * 3 + 1]
		const fci = result.faces[i * 3 + 2]
		if (fa >= vc || fb >= vc || fci >= vc) {
			oobFaces++
			if (firstOOB < 0) firstOOB = i
		}
	}
	if (oobFaces > 0) {
		console.error(
			`[ts-csg] subtract OOB: ${oobFaces}/${fc} faces reference indices >= ${vc} vertices. First at face ${firstOOB}: [${result.faces[firstOOB * 3]}, ${result.faces[firstOOB * 3 + 1]}, ${result.faces[firstOOB * 3 + 2]}]`
		)
	}

	return new CsgResultMesh(result.vertices, result.faces)
}

async function hull3(mesh1: AMesh, ...meshes: AMesh[]): Promise<AMesh> {
	const mod = await ensureInitialized()
	if (mod === null) return jscad.hull3(mesh1, ...meshes)

	if (meshes.length === 0) {
		const single = ameshToArrays(mesh1)
		const result = mod.csg_hull(single.vertices, single.faces)
		return new CsgResultMesh(result.vertices, result.faces)
	}

	// Union all meshes first, then hull the combined result
	const unionResult = await booleanReduce([mesh1, ...meshes], mod.csg_union)
	if (unionResult instanceof CsgResultMesh) {
		const result = mod.csg_hull(unionResult.rawVertices, unionResult.rawFaces)
		return new CsgResultMesh(result.vertices, result.faces)
	}
	// Shouldn't reach here (booleanReduce always returns CsgResultMesh)
	const arrays = ameshToArrays(unionResult)
	const result = mod.csg_hull(arrays.vertices, arrays.faces)
	return new CsgResultMesh(result.vertices, result.faces)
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
