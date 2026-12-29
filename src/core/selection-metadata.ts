import type {
	EdgeLoopSnapshot,
	SelectionHandle,
	SelectionLineageStep,
	SelectionSnapshot,
	Vec3Tuple,
} from './persistent-selection'

export interface MeshSelectionMetadata {
	readonly sourceId: string
	readonly lineage: readonly SelectionLineageStep[]
	readonly handles: readonly SelectionHandle[]
}

const metadataStore = new WeakMap<object, MeshSelectionMetadata>()
let nextSourceId = 1

export function createSelectionSourceId(): string {
	return `selection-source-${nextSourceId++}`
}

export function getMeshSelectionMetadata(mesh: object): MeshSelectionMetadata | undefined {
	return metadataStore.get(mesh)
}

export function setMeshSelectionMetadata(mesh: object, metadata: MeshSelectionMetadata): void {
	metadataStore.set(mesh, metadata)
}

export function addSelectionHandle(mesh: object, handle: SelectionHandle): void {
	const existing = getMeshSelectionMetadata(mesh)
	const metadata: MeshSelectionMetadata = existing ?? {
		sourceId: handle.sourceId,
		lineage: handle.lineage,
		handles: [],
	}
	const handles = metadata.handles.filter(
		(candidate) => candidate.id !== handle.id && candidate.name !== handle.name
	)
	setMeshSelectionMetadata(mesh, { ...metadata, handles: [...handles, handle] })
}

export function copyMeshSelectionMetadata(
	source: object,
	target: object,
	step?: SelectionLineageStep,
	transformPoint?: (point: Vec3Tuple) => Vec3Tuple,
	reverseWinding = false
): void {
	const metadata = getMeshSelectionMetadata(source)
	if (!metadata) return
	const lineage = step ? [...metadata.lineage, step] : [...metadata.lineage]
	const handles = metadata.handles.map((handle) => ({
		...handle,
		lineage: step ? [...handle.lineage, step] : [...handle.lineage],
		snapshot: transformPoint
			? transformSnapshot(handle.snapshot, transformPoint, reverseWinding)
			: cloneSnapshot(handle.snapshot),
	}))
	setMeshSelectionMetadata(target, { sourceId: metadata.sourceId, lineage, handles })
}

export function cloneSnapshot(snapshot: SelectionSnapshot): SelectionSnapshot {
	switch (snapshot.kind) {
		case 'face':
			return {
				kind: 'face',
				faces: [...snapshot.faces],
				triangles: snapshot.triangles.map(
					(triangle) =>
						[
							[...triangle[0]] as Vec3Tuple,
							[...triangle[1]] as Vec3Tuple,
							[...triangle[2]] as Vec3Tuple,
						] as [Vec3Tuple, Vec3Tuple, Vec3Tuple]
				),
				normals: snapshot.normals.map((normal) => [...normal] as Vec3Tuple),
				centroids: snapshot.centroids.map((centroid) => [...centroid] as Vec3Tuple),
				areas: [...snapshot.areas],
			}
		case 'edge':
			return {
				kind: 'edge',
				edges: snapshot.edges.map((edge) => [edge[0], edge[1]] as [number, number]),
				segments: snapshot.segments.map(
					(segment) =>
						[[...segment[0]] as Vec3Tuple, [...segment[1]] as Vec3Tuple] as [Vec3Tuple, Vec3Tuple]
				),
				...(snapshot.loop ? { loop: cloneLoop(snapshot.loop) } : {}),
			}
		case 'vertex':
			return {
				kind: 'vertex',
				vertices: [...snapshot.vertices],
				points: snapshot.points.map((point) => [...point] as Vec3Tuple),
			}
	}
}

function cloneLoop(loop: EdgeLoopSnapshot): EdgeLoopSnapshot {
	return {
		vertices: [...loop.vertices],
		points: loop.points.map((point) => [...point] as Vec3Tuple),
		edges: loop.edges.map((edge) => [edge[0], edge[1]] as [number, number]),
		closed: loop.closed,
		normal: [...loop.normal] as Vec3Tuple,
		centroid: [...loop.centroid] as Vec3Tuple,
		perimeter: loop.perimeter,
		area: loop.area,
	}
}

export function transformSnapshot(
	snapshot: SelectionSnapshot,
	transformPoint: (point: Vec3Tuple) => Vec3Tuple,
	reverseWinding = false
): SelectionSnapshot {
	switch (snapshot.kind) {
		case 'face': {
			const triangles = snapshot.triangles.map((triangle) => {
				const transformed = triangle.map((point) => transformPoint(point)) as [
					Vec3Tuple,
					Vec3Tuple,
					Vec3Tuple,
				]
				return reverseWinding
					? ([transformed[0], transformed[2], transformed[1]] as [Vec3Tuple, Vec3Tuple, Vec3Tuple])
					: transformed
			})
			return {
				kind: 'face',
				faces: [...snapshot.faces],
				triangles,
				normals: triangles.map((triangle) => faceNormal(triangle[0], triangle[1], triangle[2])),
				centroids: triangles.map((triangle) => faceCentroid(triangle[0], triangle[1], triangle[2])),
				areas: triangles.map((triangle) => faceArea(triangle[0], triangle[1], triangle[2])),
			}
		}
		case 'edge': {
			const segments = snapshot.segments.map(
				(segment) =>
					[transformPoint(segment[0]), transformPoint(segment[1])] as [Vec3Tuple, Vec3Tuple]
			)
			return {
				kind: 'edge',
				edges: snapshot.edges.map((edge) => [edge[0], edge[1]] as [number, number]),
				segments,
				...(snapshot.loop
					? { loop: transformLoop(snapshot.loop, transformPoint, reverseWinding) }
					: {}),
			}
		}
		case 'vertex':
			return {
				kind: 'vertex',
				vertices: [...snapshot.vertices],
				points: snapshot.points.map((point) => transformPoint(point)),
			}
	}
}

function transformLoop(
	loop: EdgeLoopSnapshot,
	transformPoint: (point: Vec3Tuple) => Vec3Tuple,
	reverseWinding: boolean
): EdgeLoopSnapshot {
	let points = loop.points.map((point) => transformPoint(point))
	let vertices = [...loop.vertices]
	let edges = loop.edges.map((edge) => [edge[0], edge[1]] as [number, number])
	if (reverseWinding) {
		points = points.reverse()
		vertices = vertices.reverse()
		edges = edges.reverse().map(([a, b]) => [b, a] as [number, number])
	}
	const normal = newellNormal(points)
	const centroid = average(points)
	return {
		vertices,
		points,
		edges,
		closed: loop.closed,
		normal: normal[0] === 0 && normal[1] === 0 && normal[2] === 0 ? loop.normal : normal,
		centroid,
		perimeter: loopPerimeter(points, loop.closed),
		area: loop.closed ? newellArea(points) : 0,
	}
}

function sub(a: Vec3Tuple, b: Vec3Tuple): Vec3Tuple {
	return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
}

function cross(a: Vec3Tuple, b: Vec3Tuple): Vec3Tuple {
	return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
}

function length(a: Vec3Tuple): number {
	return Math.hypot(a[0], a[1], a[2])
}

function normalize(a: Vec3Tuple): Vec3Tuple {
	const len = length(a)
	return len > 0 ? [a[0] / len, a[1] / len, a[2] / len] : [0, 0, 0]
}

function faceNormal(a: Vec3Tuple, b: Vec3Tuple, c: Vec3Tuple): Vec3Tuple {
	return normalize(cross(sub(b, a), sub(c, a)))
}

function faceCentroid(a: Vec3Tuple, b: Vec3Tuple, c: Vec3Tuple): Vec3Tuple {
	return [(a[0] + b[0] + c[0]) / 3, (a[1] + b[1] + c[1]) / 3, (a[2] + b[2] + c[2]) / 3]
}

function faceArea(a: Vec3Tuple, b: Vec3Tuple, c: Vec3Tuple): number {
	return length(cross(sub(b, a), sub(c, a))) / 2
}

function average(points: readonly Vec3Tuple[]): Vec3Tuple {
	if (points.length === 0) return [0, 0, 0]
	const sum = points.reduce<Vec3Tuple>(
		(acc, point) => [acc[0] + point[0], acc[1] + point[1], acc[2] + point[2]],
		[0, 0, 0]
	)
	return [sum[0] / points.length, sum[1] / points.length, sum[2] / points.length]
}

function newellVector(points: readonly Vec3Tuple[]): Vec3Tuple {
	let nx = 0
	let ny = 0
	let nz = 0
	for (let i = 0; i < points.length; i++) {
		const current = points[i]
		const next = points[(i + 1) % points.length]
		nx += (current[1] - next[1]) * (current[2] + next[2])
		ny += (current[2] - next[2]) * (current[0] + next[0])
		nz += (current[0] - next[0]) * (current[1] + next[1])
	}
	return [nx, ny, nz]
}

function newellNormal(points: readonly Vec3Tuple[]): Vec3Tuple {
	return normalize(newellVector(points))
}

function newellArea(points: readonly Vec3Tuple[]): number {
	return length(newellVector(points)) / 2
}

function loopPerimeter(points: readonly Vec3Tuple[], closed: boolean): number {
	let perimeter = 0
	for (let i = 0; i + 1 < points.length; i++) perimeter += length(sub(points[i + 1], points[i]))
	if (closed && points.length > 1) perimeter += length(sub(points[0], points[points.length - 1]))
	return perimeter
}
