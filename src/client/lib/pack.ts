import { type AMesh, MeshBase, Vector3, v3 } from '@tsculpt'

export interface MeshPack {
	vertices: Float32Array
	indices: Uint32Array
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
