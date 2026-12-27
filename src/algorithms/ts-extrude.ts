import { Algorithms } from '@tsculpt/ts/di'
import { AMesh, v3 } from '@tsculpt/types'
import type { AContour, ContourBase, Vector3 } from '@tsculpt/types'
import earcut from 'earcut'
import type { ExtrusionResult } from '../../public/ts-extrude-wasm/ts_extrude.js'
import { readWasmBytes } from './wasm'

type TsExtrudeModule = typeof import('../../public/ts-extrude-wasm/ts_extrude.js')

let initialization: Promise<TsExtrudeModule> | null = null

/**
 * Extrusion result intermediate class
 */
class ExtrusionMesh extends AMesh {
	private _vertices: Vector3[]
	private _faces: [number, number, number][]

	constructor(vertices: Vector3[], faces: [number, number, number][]) {
		super()
		this._vertices = vertices
		this._faces = faces
	}

	get vectors(): readonly Vector3[] {
		return this._vertices
	}

	get faces(): readonly [number, number, number][] {
		return this._faces
	}

	get verticed(): [Vector3, Vector3, Vector3][] {
		const validFaces: [Vector3, Vector3, Vector3][] = []
		for (const face of this._faces) {
			const v0 = this._vertices[face[0]]
			const v1 = this._vertices[face[1]]
			const v2 = this._vertices[face[2]]

			// Only add faces with all valid vertices
			if (v0 && v1 && v2) {
				validFaces.push([v0, v1, v2])
			}
		}

		return validFaces
	}
}

interface ContourArrays {
	/** Concatenated x,y pairs for every ring of every sample. */
	vertices: Float32Array
	/** Per-ring starting point offset into `vertices`. */
	ringOffsets: Uint32Array
	/** Per-ring point count. */
	ringLengths: Uint32Array
	/** Per-sample starting ring index into `ringOffsets`/`ringLengths`. */
	sampleRingOffsets: Uint32Array
	/** Per-sample ring count. */
	sampleRingCounts: Uint32Array
	/** Start cap triangles as local sample point-index triples (final winding). */
	startCapIndices: Uint32Array
	/** End cap triangles as local sample point-index triples (final winding). */
	endCapIndices: Uint32Array
}

type RingPoint = { x: number; y: number }

// Triangulate one shape's outer ring + holes (in flatten order) through
// earcut, mapping each triangle back to sample-local point indices. Holes
// stay owned by their shape so caps never bridge across holes or shapes.
function capTrianglesForShape(
	outer: Iterable<RingPoint>,
	holes: Iterable<Iterable<RingPoint>>,
	shapeStartLocal: number,
	winding: 'cw' | 'ccw'
): number[] {
	const coords: number[] = []
	const holeIndices: number[] = []
	for (const p of outer) coords.push(p.x, p.y)
	for (const hole of holes) {
		const ring: RingPoint[] = []
		for (const p of hole) ring.push(p)
		if (ring.length === 0) continue
		holeIndices.push(coords.length / 2)
		for (const p of ring) coords.push(p.x, p.y)
	}
	if (coords.length < 6) return []
	const indices = earcut(coords, holeIndices.length > 0 ? holeIndices : undefined)
	const triangles: number[] = []
	for (let i = 0; i + 2 < indices.length; i += 3) {
		const a = shapeStartLocal + indices[i]
		const b = shapeStartLocal + indices[i + 1]
		const c = shapeStartLocal + indices[i + 2]
		// earcut emits CCW triangles; the start (bottom) cap needs CW while
		// the end (top) cap stays CCW (mirroring Shape.triangulate).
		if (winding === 'cw') triangles.push(a, c, b)
		else triangles.push(a, b, c)
	}
	return triangles
}

/**
 * Convert AContour to flat arrays for WASM, preserving ring boundaries and
 * hole ownership: each shape's outer ring and its holes are separate rings in
 * every sample, and start/end caps are triangulated with their holes intact.
 */
function contourToFlatArrays(
	contour: AContour | ((t: number) => ContourBase),
	samples: number,
	caps: boolean
): ContourArrays {
	const vertices: number[] = []
	const ringOffsets: number[] = []
	const ringLengths: number[] = []
	const sampleRingOffsets: number[] = []
	const sampleRingCounts: number[] = []
	const startCap: number[] = []
	const endCap: number[] = []

	const pushRing = (ring: Iterable<RingPoint>) => {
		ringOffsets.push(vertices.length / 2)
		let count = 0
		for (const p of ring) {
			vertices.push(p.x, p.y)
			count++
		}
		ringLengths.push(count)
	}

	for (let i = 0; i < samples; i++) {
		sampleRingOffsets.push(ringOffsets.length)

		// Get contour for this sample (handle both static and parametric contours)
		const currentContour = typeof contour === 'function' ? contour(i / (samples - 1)) : contour
		const sampleStartLocal = vertices.length / 2
		const capTarget = caps && i === 0 ? startCap : caps && i === samples - 1 ? endCap : null
		const capWinding = i === 0 ? 'cw' : 'ccw'
		let ringCount = 0

		for (const shape of currentContour) {
			const shapeStartLocal = vertices.length / 2 - sampleStartLocal
			pushRing(shape.polygon)
			ringCount++
			for (const hole of shape.holes) {
				pushRing(hole)
				ringCount++
			}
			if (capTarget) {
				const triangles = capTrianglesForShape(
					shape.polygon,
					shape.holes,
					shapeStartLocal,
					capWinding
				)
				for (const index of triangles) capTarget.push(index)
			}
		}

		sampleRingCounts.push(ringCount)
	}

	return {
		vertices: new Float32Array(vertices),
		ringOffsets: new Uint32Array(ringOffsets),
		ringLengths: new Uint32Array(ringLengths),
		sampleRingOffsets: new Uint32Array(sampleRingOffsets),
		sampleRingCounts: new Uint32Array(sampleRingCounts),
		startCapIndices: new Uint32Array(startCap),
		endCapIndices: new Uint32Array(endCap),
	}
}

function takeResultArrays(result: ExtrusionResult) {
	try {
		return { vertices: result.vertices, faces: result.faces }
	} finally {
		result.free()
	}
}

/**
 * Convert WASM result back to MeshBase
 */
function wasmResultToMesh(result: ReturnType<typeof takeResultArrays>): AMesh {
	const vertices: Vector3[] = []
	const faces: [number, number, number][] = []

	// Convert flat vertex array to Vector3[]
	for (let i = 0; i < result.vertices.length; i += 3) {
		vertices.push(v3(result.vertices[i], result.vertices[i + 1], result.vertices[i + 2]))
	}

	const vertexCount = vertices.length

	// Convert flat face array to face triplets
	for (let i = 0; i < result.faces.length; i += 3) {
		const v0 = result.faces[i]
		const v1 = result.faces[i + 1]
		const v2 = result.faces[i + 2]

		// Validate face indices to prevent undefined vertex access
		if (v0 < vertexCount && v1 < vertexCount && v2 < vertexCount) {
			faces.push([v0, v1, v2] as [number, number, number])
		}
	}

	return new ExtrusionMesh(vertices, faces)
}

/**
 * Ensure the WASM module is initialized
 */
async function initializeTsExtrude(): Promise<TsExtrudeModule> {
	const wasmModule = await import('../../public/ts-extrude-wasm/ts_extrude.js')
	if (typeof process !== 'undefined' && process.versions?.node) {
		// See ts-csg.ts: pass wasm bytes under Node (no fetch/import.meta in bundle).
		await wasmModule.default({
			module_or_path: await readWasmBytes('../../public/ts-extrude-wasm/ts_extrude_bg.wasm'),
		})
	} else {
		// wasm-pack web glue defaults to `new URL('ts_extrude_bg.wasm', import.meta.url)`.
		await wasmModule.default()
	}
	return wasmModule
}

function ensureTsExtrudeInitialized(): Promise<TsExtrudeModule> {
	initialization ??= initializeTsExtrude().catch((error) => {
		initialization = null
		console.error('Failed to initialize TsExtrude WASM module:', error)
		throw error
	})
	return initialization
}

/**
 * Main extrusion function using WASM
 */
export const extrudeWasm = async (
	path: (t: number) => { o: Vector3; x: Vector3; y: Vector3 },
	contour: AContour | ((t: number) => ContourBase),
	samples: number,
	caps = true
): Promise<AMesh> => {
	const mod = await ensureTsExtrudeInitialized()

	// Build path arrays
	const pathOrigins: number[] = []
	const pathXAxes: number[] = []
	const pathYAxes: number[] = []

	for (let i = 0; i < samples; i++) {
		const t = i / (samples - 1)
		const frame = path(t)
		pathOrigins.push(frame.o.x, frame.o.y, frame.o.z)
		pathXAxes.push(frame.x.x, frame.x.y, frame.x.z)
		pathYAxes.push(frame.y.x, frame.y.y, frame.y.z)
	}

	// Build contour arrays
	const contourArrays = contourToFlatArrays(contour, samples, caps)

	// Call WASM
	const result = mod.extrude_wasm(
		new Float32Array(pathOrigins),
		new Float32Array(pathXAxes),
		new Float32Array(pathYAxes),
		contourArrays.vertices,
		contourArrays.ringOffsets,
		contourArrays.ringLengths,
		contourArrays.sampleRingOffsets,
		contourArrays.sampleRingCounts,
		contourArrays.startCapIndices,
		contourArrays.endCapIndices,
		caps
	)

	return wasmResultToMesh(takeResultArrays(result))
}

/**
 * Parallel extrusion using segment splitting
 */
export const extrudeParallelWasm = async (
	path: (t: number) => { o: Vector3; x: Vector3; y: Vector3 },
	contour: AContour | ((t: number) => ContourBase),
	samples: number,
	caps = true,
	workerCount = 4
): Promise<AMesh> => {
	const mod = await ensureTsExtrudeInitialized()

	// Build path arrays
	const pathOrigins: number[] = []
	const pathXAxes: number[] = []
	const pathYAxes: number[] = []

	for (let i = 0; i < samples; i++) {
		const t = i / (samples - 1)
		const frame = path(t)
		pathOrigins.push(frame.o.x, frame.o.y, frame.o.z)
		pathXAxes.push(frame.x.x, frame.x.y, frame.x.z)
		pathYAxes.push(frame.y.x, frame.y.y, frame.y.z)
	}

	// Build contour arrays
	const contourArrays = contourToFlatArrays(contour, samples, caps)

	// Split sample pairs [pairStart, pairEnd) into contiguous segments so
	// every pair is generated exactly once (segments share boundary samples
	// through the shared contour data rather than dropping the cross-segment
	// pair).
	const totalPairs = samples - 1
	const segmentSize = Math.max(1, Math.ceil(totalPairs / workerCount))
	const segments: Array<{
		pairStart: number
		pairEnd: number
		isFirst: boolean
		isLast: boolean
	}> = []

	for (let i = 0; i < workerCount; i++) {
		const pairStart = i * segmentSize
		const pairEnd = Math.min((i + 1) * segmentSize, totalPairs)
		if (pairStart >= pairEnd) break
		segments.push({
			pairStart,
			pairEnd,
			isFirst: i === 0,
			isLast: pairEnd >= totalPairs,
		})
	}

	// Merge results
	const allVertices: Vector3[] = []
	const allFaces: [number, number, number][] = []
	// Shared samples have identical Float32 coordinates in both segments.
	// Use exact keys so stitching does not close small intended gaps.
	const vertexIndices = new Map<string, number>()

	for (const seg of segments) {
		const result = takeResultArrays(
			mod.extrude_segment_wasm(
				new Float32Array(pathOrigins),
				new Float32Array(pathXAxes),
				new Float32Array(pathYAxes),
				contourArrays.vertices,
				contourArrays.ringOffsets,
				contourArrays.ringLengths,
				contourArrays.sampleRingOffsets,
				contourArrays.sampleRingCounts,
				contourArrays.startCapIndices,
				contourArrays.endCapIndices,
				seg.pairStart,
				seg.pairEnd,
				caps,
				seg.isFirst,
				seg.isLast
			)
		)
		const indices = new Uint32Array(result.vertices.length / 3)
		for (let i = 0; i < result.vertices.length; i += 3) {
			const x = result.vertices[i]
			const y = result.vertices[i + 1]
			const z = result.vertices[i + 2]
			const key = `${x},${y},${z}`
			let index = vertexIndices.get(key)
			if (index === undefined) {
				index = allVertices.length
				vertexIndices.set(key, index)
				allVertices.push(v3(x, y, z))
			}
			indices[i / 3] = index
		}

		for (let i = 0; i < result.faces.length; i += 3) {
			const [a, b, c] = [result.faces[i], result.faces[i + 1], result.faces[i + 2]]
			if (a >= indices.length || b >= indices.length || c >= indices.length)
				throw new Error('Invalid segment vertex index')
			allFaces.push([indices[a], indices[b], indices[c]])
		}
	}

	return new ExtrusionMesh(allVertices, allFaces)
}

// Initialize WASM on module load
ensureTsExtrudeInitialized().catch(() => {
	// Silently fail initialization, will retry on first use
})

export default {
	extrudeWasm,
} satisfies Partial<Algorithms>
