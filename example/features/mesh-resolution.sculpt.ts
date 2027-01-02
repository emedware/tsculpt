/**
 * The starting box measures 20 × 12 × 8 mm and has 12 triangles before the optional top
 * removal.
 */
import {
	type AMesh,
	type Integer,
	MeshBase,
	type Vector3,
	box,
	decimateMeshDetailed,
	subdivideMesh,
	v3,
} from 'tsculpt'

async function closedBox(): Promise<MeshBase> {
	return await box({ radius: v3(10, 6, 4) }).compute()
}

// Drop the top face so the four rim edges form one boundary loop.
async function openBoxSource(): Promise<MeshBase> {
	const closed = await closedBox()
	const faces = closed.faces.filter((face) => !face.every((i) => closed.vectors[i].z > 0))
	return new MeshBase(faces, closed.vectors)
}

function refine(source: MeshBase, iterations: number) {
	const refined = subdivideMesh(source, iterations)
	console.warn(
		`subdivide: ${source.faces.length} -> ${refined.faces.length} triangles (${iterations} iteration(s))`
	)
	return refined
}

function simplify(source: MeshBase, target: number) {
	const result = decimateMeshDetailed(source, target)
	console.warn(
		`decimate: ${result.sourceTriangles} -> ${result.achievedTriangles} triangles` +
			` (target ${result.targetTriangles}, stopped: ${result.stoppedReason}, collapses: ${result.collapses})`
	)
	return result.mesh
}

// Concatenate disjoint copies so the layout keeps every face and boundary.
function combine(...meshes: AMesh[]): MeshBase {
	const faces: [number, number, number][] = []
	const vectors: Vector3[] = []
	for (const mesh of meshes) {
		const offset = vectors.length
		vectors.push(...mesh.vectors)
		for (const face of mesh.faces)
			faces.push([face[0] + offset, face[1] + offset, face[2] + offset])
	}
	return new MeshBase(faces, vectors)
}

/**
 * From left to right, compare the original box, the subdivided box and the simplified
 * mesh.
 */
export default async function compare({
	/** Subdivide iterations */ iterations = 1 as Integer<0, 2>,
	/** Target triangles */ target = 24 as Integer<4, 192>,
} = {}) {
	const source = await closedBox()
	const refined = refine(source, iterations)
	const simplified = simplify(refined, target)
	return combine(source.translate(v3(-25, 0, 0)), refined, simplified.translate(v3(25, 0, 0)))
}

/** Each iteration of Loop subdivision quadruples the triangle count. */
export async function refined({
	/** Subdivide iterations */ iterations = 1 as Integer<0, 2>,
} = {}) {
	return refine(await closedBox(), iterations)
}

/** The console reports how many triangles remain after simplification. */
export async function simplified({
	/** Subdivide iterations */ iterations = 1 as Integer<0, 2>,
	/** Target triangles */ target = 24 as Integer<4, 192>,
} = {}) {
	return simplify(refine(await closedBox(), iterations), target)
}

/** Simplification preserves the open rim and can stop above the target triangle count. */
export async function openBox({
	/** Subdivide iterations */ iterations = 1 as Integer<0, 2>,
	/** Target triangles */ target = 24 as Integer<4, 192>,
} = {}) {
	const refinedOpen = refine(await openBoxSource(), iterations)
	const simplifiedOpen = simplify(refinedOpen, target)
	console.warn(
		'open box rim boundary edges retained:',
		simplifiedOpen.analyze({ diagnostics: 'silent' }).boundaryEdges
	)
	return simplifiedOpen
}
