import {
	type AMesh,
	type GeometryStats,
	MeshBase,
	type ModelDiagnostic,
	Vector3,
	v3,
} from '@tsculpt'

export interface MeshPack {
	vertices: Float32Array
	indices: Uint32Array
	/** Statistics computed in the worker (off the main thread), when available. */
	stats?: GeometryStats
	/** Generation keys actually read during this render (per-evaluation read set for discovery). */
	reads?: string[]
	/** Model diagnostics reported during this render. */
	diagnostics?: ModelDiagnostic[]
	/** Deferred host print-feature analysis request resolved from the render model values. */
	hostAnalysis?: { profile: string; label?: string }
}

export type AnalyzedGeometryStats = GeometryStats & {
	hostDiagnostics?: ModelDiagnostic[]
}

export function isMeshPack(value: unknown): value is MeshPack {
	return (
		typeof value === 'object' &&
		value !== null &&
		value instanceof Object &&
		'vertices' in value &&
		'indices' in value &&
		(value as MeshPack).vertices instanceof Float32Array &&
		(value as MeshPack).indices instanceof Uint32Array
	)
}

/**
 * Pack a mesh into worker-owned buffers suitable for transfer.
 * `packMesh` may return buffers borrowed from mesh/cache storage
 * (TypedMesh / CsgResultMesh fast paths); transferring those would
 * detach the source. This copies them, so only the copies detach.
 */
export function packMeshForTransfer(
	mesh: AMesh,
	options: { analyze?: boolean } = {}
): { pack: MeshPack; transfer: Transferable[] } {
	const source = packMesh(mesh)
	const vertices = source.vertices.slice()
	const indices = source.indices.slice()
	const transfer: Transferable[] = []
	for (const buffer of [vertices.buffer, indices.buffer]) {
		if (!transfer.includes(buffer as Transferable)) transfer.push(buffer as Transferable)
	}
	const pack: MeshPack = { vertices, indices }
	// Stats must describe the canonical representation that is displayed and
	// exported — i.e. the pack after unpackMesh()'s MeshBase deduplication —
	// not the source mesh, whose topology may differ (e.g. a non-indexed
	// soup with duplicate vertices analyzes as open 36v, while its unpacked
	// form is a watertight 8v box).
	//
	// The preview path passes { analyze: false }: geometry transfers first and
	// canonical stats are computed afterwards on a separate analysis worker
	// (see analyzePack / source.ts), so analysis never delays the first frame
	// and a failed analysis cannot fail the render. Default (analyze: true)
	// keeps the existing synchronous-stats behavior for other callers.
	if (options.analyze !== false) {
		try {
			pack.stats = analyzePack(pack)
		} catch (error) {
			console.warn('[packMeshForTransfer] analyze failed; preview stats omitted', error)
		}
	}
	return { pack, transfer }
}

/** Statistics of the canonical (unpacked/exported) form of a pack. */
export function analyzePack(pack: MeshPack): GeometryStats {
	return unpackMesh(pack).analyze({ diagnostics: 'silent' })
}

/** Bounding box of packed vertices: [minX,minY,minZ,maxX,maxY,maxZ]. */
export function packBounds(
	vertices: Float32Array
): [number, number, number, number, number, number] {
	const bounds: [number, number, number, number, number, number] = [
		Number.POSITIVE_INFINITY,
		Number.POSITIVE_INFINITY,
		Number.POSITIVE_INFINITY,
		Number.NEGATIVE_INFINITY,
		Number.NEGATIVE_INFINITY,
		Number.NEGATIVE_INFINITY,
	]
	for (let i = 0; i + 2 < vertices.length; i += 3) {
		for (let axis = 0; axis < 3; axis++) {
			const value = vertices[i + axis]
			if (value < bounds[axis]) bounds[axis] = value
			if (value > bounds[axis + 3]) bounds[axis + 3] = value
		}
	}
	return bounds
}

/** Grid step ("nice number") for a span — same rule the Viewer used inline. */
export function previewGridStep(span: number): number {
	if (!Number.isFinite(span) || span <= 0) return 0
	const targetStep = span / 12
	const magnitude = 10 ** Math.floor(Math.log10(targetStep))
	return ([1, 2, 5, 10].find((factor) => factor * magnitude >= targetStep) ?? 10) * magnitude
}

export interface GridRange {
	min: number
	max: number
}

/** Effective per-axis tick ranges for a grid over `bounds` at `step`. */
export function previewGridRanges(
	bounds: readonly [number, number, number, number, number, number],
	step: number
): [GridRange, GridRange, GridRange] {
	const axes = [0, 1, 2] as const
	return axes.map((axis) => ({
		min: Math.floor(bounds[axis] / step) - 1,
		max: Math.ceil(bounds[axis + 3] / step) + 1,
	})) as [GridRange, GridRange, GridRange]
}

/** Grid plane position per normal axis: 0 when the range straddles it, else the near edge. */
export function previewGridPlanes(
	ranges: readonly GridRange[],
	step: number
): [number, number, number] {
	return ranges.map(({ min, max }) => (min <= 0 && max >= 0 ? 0 : min * step)) as [
		number,
		number,
		number,
	]
}

/**
 * Cache key for a reference grid, derived from the *effective* grid
 * (per-axis ranges, plane positions, step, theme) — not raw bounds, so a
 * bounds wiggle inside the same ranges/planes reuses the existing grid
 * (including its label textures) instead of rebuilding it.
 */
export function previewGridCacheKey(
	ranges: readonly GridRange[],
	planes: readonly number[],
	step: number,
	theme: string
): string {
	return [
		...ranges.flatMap(({ min, max }) => [String(min), String(max)]),
		...planes.map((plane) => plane.toPrecision(10)),
		step.toPrecision(10),
		theme,
	].join('|')
}

/**
 * Vertex/face counts for status displays. Worker (canonical) stats win over
 * raw pack lengths: the unpacked/exported form dedupes vertices, so a
 * 36-vertex soup pack is a 8-vertex box — counts must describe the same
 * canonical mesh as the rest of the stats.
 */
export function canonicalStatusCounts(
	stats: GeometryStats | null | undefined,
	fallbackVertices?: number,
	fallbackFaces?: number
): { vertices: number; faces: number } {
	return {
		vertices: stats?.vertexCount ?? fallbackVertices ?? 0,
		faces: stats?.faceCount ?? fallbackFaces ?? 0,
	}
}

export function packMesh(mesh: AMesh): MeshPack {
	// Check if mesh has typed array methods (TypedMesh)
	if ('verticesTyped' in mesh && 'facesTyped' in mesh) {
		const typedMesh = mesh as any
		console.debug('[packMesh] fast path via TypedMesh')
		return {
			vertices: typedMesh.verticesTyped,
			indices: typedMesh.facesTyped,
		}
	}

	// Check for CsgResultMesh-like: has rawVertices/rawFaces
	if ('rawVertices' in mesh && 'rawFaces' in mesh) {
		const csgMesh = mesh as any
		const rawVerts: Float32Array = csgMesh.rawVertices
		const rawFaces: Uint32Array = csgMesh.rawFaces
		const vertexCount = Math.floor(rawVerts.length / 3)
		const rawFaceCount = Math.floor(rawFaces.length / 3)

		// Filter out OOB and degenerate faces from raw WASM output
		const cleanFaces: number[] = []
		let oobSkipped = 0
		let degenSkipped = 0
		for (let i = 0; i < rawFaceCount; i++) {
			const a = rawFaces[i * 3]
			const b = rawFaces[i * 3 + 1]
			const c = rawFaces[i * 3 + 2]
			if (a >= vertexCount || b >= vertexCount || c >= vertexCount) {
				oobSkipped++
				continue
			}
			if (a === b || b === c || a === c) {
				degenSkipped++
				continue
			}
			cleanFaces.push(a, b, c)
		}
		const cleanIndices = new Uint32Array(cleanFaces)

		console.debug(
			'[packMesh] CsgResultMesh fast path:',
			'vertices=',
			vertexCount,
			'rawFaces=',
			rawFaceCount,
			'cleanFaces=',
			cleanFaces.length / 3,
			oobSkipped > 0 ? `OOB skipped:${oobSkipped}` : '',
			degenSkipped > 0 ? `degen skipped:${degenSkipped}` : ''
		)
		return {
			vertices: rawVerts,
			indices: cleanIndices,
		}
	}

	// Fallback to conversion for regular Mesh
	console.debug('[packMesh] slow path, iterating vectors/faces')
	const vStart = performance.now()
	const vertices = new Float32Array(mesh.vectors.length * 3)
	let i = 0
	for (const vector of mesh.vectors) {
		vertices[i++] = vector[0]
		vertices[i++] = vector[1]
		vertices[i++] = vector[2]
	}

	// Extract face indices from Numbers3 array
	const indices = new Uint32Array(mesh.faces.length * 3)
	i = 0
	let maxIdx = 0
	for (const face of mesh.faces) {
		if (face[0] > maxIdx) maxIdx = face[0]
		if (face[1] > maxIdx) maxIdx = face[1]
		if (face[2] > maxIdx) maxIdx = face[2]
		indices[i++] = face[0]
		indices[i++] = face[1]
		indices[i++] = face[2]
	}
	console.debug(
		'[packMesh] slow path result:',
		mesh.faces.length,
		'faces,',
		mesh.vectors.length,
		'vertices, maxIdx',
		maxIdx,
		'took',
		(performance.now() - vStart).toFixed(1),
		'ms'
	)

	return { vertices, indices }
}

export function unpackMesh(pack: MeshPack): AMesh {
	// Check for common corruptions
	const vertexCount = pack.vertices.length / 3
	const faceCount = pack.indices.length / 3
	let maxIdx = 0
	let oobCount = 0
	for (let i = 0; i < pack.indices.length; i++) {
		if (pack.indices[i] > maxIdx) maxIdx = pack.indices[i]
		if (pack.indices[i] >= vertexCount) oobCount++
	}
	if (oobCount > 0) {
		console.warn(
			'[unpackMesh] OOB indices:',
			oobCount,
			'of',
			pack.indices.length,
			'maxIdx',
			maxIdx,
			'vertexCount',
			vertexCount
		)
	}
	console.debug('[unpackMesh]', faceCount, 'faces,', vertexCount, 'vertices, maxIdx', maxIdx)

	// Convert Float32Array back to Vector3 array
	const vectors: Vector3[] = []
	for (let i = 0; i < pack.vertices.length; i += 3) {
		vectors.push(v3(pack.vertices[i], pack.vertices[i + 1], pack.vertices[i + 2]))
	}

	// Convert Uint32Array back to Numbers3 array
	const faces: [number, number, number][] = []
	for (let i = 0; i < pack.indices.length; i += 3) {
		faces.push([pack.indices[i], pack.indices[i + 1], pack.indices[i + 2]])
	}

	// Create a new Mesh from the unpacked data
	const mesh = new MeshBase(faces, vectors)

	// Post-construction validation
	const finalVerts = mesh.vectors.length
	const finalFaces = mesh.faces.length
	let finalMaxIdx = 0
	let finalDegenerate = 0
	for (const f of mesh.faces) {
		if (f[0] > finalMaxIdx) finalMaxIdx = f[0]
		if (f[1] > finalMaxIdx) finalMaxIdx = f[1]
		if (f[2] > finalMaxIdx) finalMaxIdx = f[2]
		if (f[0] === f[1] || f[1] === f[2] || f[0] === f[2]) finalDegenerate++
	}
	const finalOob = finalMaxIdx >= finalVerts
	console.debug(
		'[unpackMesh] final mesh:',
		finalFaces,
		'faces,',
		finalVerts,
		'vertices, maxIdx',
		finalMaxIdx,
		finalDegenerate > 0 ? `degenerate:${finalDegenerate}` : '',
		finalOob ? 'OOB!' : ''
	)
	if (finalOob || finalDegenerate > 0) {
		console.warn('[unpackMesh] MESH CORRUPTION after construction:', {
			originalFaces: faceCount,
			originalVerts: vertexCount,
			finalFaces,
			finalVerts,
			finalMaxIdx,
			finalDegenerate,
			finalOob,
		})
	}

	return mesh
}
