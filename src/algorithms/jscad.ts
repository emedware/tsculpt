import { booleans, geometries } from '@jscad/modeling'
import { Color, Geom3, Poly3 } from '@jscad/modeling/src/geometries/types'
import { Mat4 } from '@jscad/modeling/src/maths/mat4'
import { Vec3 } from '@jscad/modeling/src/maths/vec3'
import { hull } from '@jscad/modeling/src/operations/hulls'
import { Algorithms } from '@tsculpt/ts/di'
import { type AMesh, IntermediateMesh, type MeshSpecification, Vector3 } from '@tsculpt/types'
const { union, intersect, subtract } = booleans

const { geom3, poly3 } = geometries

function triangles(polygon: [number, number, number][]) {
	const vectors = polygon.map((v) => new Vector3(...v))
	const triangles: [Vector3, Vector3, Vector3][] = []
	for (let i = 1; i < vectors.length - 1; ++i) {
		triangles.push([vectors[0], vectors[i], vectors[i + 1]])
	}
	return triangles
}

class JscadMesh extends IntermediateMesh implements Geom3 {
	get polygons(): Poly3[] {
		return this.mesh.polygons
	}
	get transforms(): Mat4 {
		return this.mesh.transforms
	}
	get color(): Color | undefined {
		return this.mesh.color
	}
	constructor(public mesh: Geom3) {
		super()
	}

	toMesh(): MeshSpecification {
		const polys = this.polygons.reduce(
			(acc, p) => {
				acc.push(...triangles(p.vertices))
				return acc
			},
			[] as [Vector3, Vector3, Vector3][]
		)
		return polys
	}
}

function jscadMesh(mesh: AMesh, label?: string): JscadMesh {
	if (mesh instanceof JscadMesh) return mesh

	// Validate mesh has valid data
	const faceCount = mesh.verticed.length
	if (label) {
		console.log(`[jscad] ${label}: ${faceCount} faces, ${mesh.vectors.length} vectors`)
	}
	if (faceCount === 0) {
		return new JscadMesh(geom3.create([]))
	}

	// Filter out faces with undefined vertices and create polygons
	const validPolys = mesh.verticed
		.filter((face) => face[0] && face[1] && face[2])
		.map((face) => poly3.create(face as unknown as Vec3[]))

	if (label && validPolys.length !== faceCount) {
		console.log(`[jscad] ${label}: ${faceCount - validPolys.length} faces filtered out`)
	}

	if (validPolys.length === 0) {
		return new JscadMesh(geom3.create([]))
	}

	const result = new JscadMesh(geom3.create(validPolys))
	if (label) {
		console.log(
			`[jscad] ${label} → Geom3: ${result.polygons.length} polys, ` +
				`${result.polygons.reduce((s, p) => s + p.vertices.length, 0)} total verts`
		)
	}
	return result
}
function jscadMeshes(meshes: AMesh[], label?: string): JscadMesh[] {
	return meshes.map((m, i) => jscadMesh(m, label ? `${label}[${i}]` : undefined))
}

function union3(mesh1: AMesh, ...meshes: AMesh[]): AMesh {
	const ops = jscadMeshes([mesh1, ...meshes], 'union-in')
	const result = new JscadMesh(union(...ops))
	console.log(`[jscad] union result: ${result.polygons.length} polys`)
	return result
}

function intersect3(mesh1: AMesh, ...meshes: AMesh[]): AMesh {
	const ops = jscadMeshes([mesh1, ...meshes])
	return new JscadMesh(intersect(...ops))
}

function subtract3(mesh1: AMesh, mesh2: AMesh): AMesh {
	const [op1, op2] = jscadMeshes([mesh1, mesh2], 'sub-in')
	console.log(`[jscad] subtract: A(${op1.polygons.length} polys) - B(${op2.polygons.length} polys)`)
	const result = new JscadMesh(subtract(op1, op2))
	console.log(`[jscad] subtract result: ${result.polygons.length} polys`)
	return result
}

function hull3(mesh1: AMesh, ...meshes: AMesh[]): AMesh {
	const ops = jscadMeshes([mesh1, ...meshes])
	return new JscadMesh(hull(...ops))
}

export default {
	union3,
	intersect3,
	subtract3,
	hull3,
} satisfies Partial<Algorithms>
