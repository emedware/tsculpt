import { winding } from '@tsculpt'
import { Algorithms } from '@tsculpt/ts/di'
import {
	AContour,
	APolygon,
	IntermediateContour,
	IntermediatePolygon,
	Polygon,
	Shape,
	Vector2,
} from '@tsculpt/types'

// Import the correct types
import type { Clipper2ZFactoryFunction, MainModule, PathsD } from 'clipper2-wasm/dist/clipper2z'

let module: MainModule = null!

// Clipper2 intermediate classes
class Clipper2Polygon extends IntermediatePolygon {
	constructor(public pathD: any) {
		super()
	}

	protected toPolygon(): Vector2[] {
		const vertices: Vector2[] = []
		for (let i = 0; i < this.pathD.size(); i++) {
			const point = this.pathD.get(i)
			vertices.push(new Vector2(point.x, point.y))
		}
		return vertices
	}

	static from(polygon: Polygon): Clipper2Polygon {
		if (polygon instanceof Clipper2Polygon) return polygon
		if (!module) {
			throw new Error('Clipper2 module not initialized')
		}
		const coords: number[] = []
		for (const vertex of polygon) {
			coords.push(vertex.x, vertex.y)
		}
		const pathD = module.MakePathD(coords)
		return new Clipper2Polygon(pathD)
	}
}

class Clipper2Contour extends IntermediateContour {
	constructor(public pathsD: PathsD) {
		super()
	}

	protected toContour(): Shape[] {
		if (!module) {
			throw new Error('Clipper2 module not initialized')
		}

		const shapes: Shape[] = []

		// Group paths by their winding order to determine main polygons vs holes
		const mainPolygons: Vector2[][] = []
		const holes: Vector2[][] = []

		for (let i = 0; i < this.pathsD.size(); i++) {
			const path = this.pathsD.get(i)
			const vertices: Vector2[] = []

			for (let j = 0; j < path.size(); j++) {
				const point = path.get(j)
				vertices.push(new Vector2(point.x, point.y))
			}

			// Skip empty paths
			if (vertices.length === 0) continue

			// Determine winding order to classify as main polygon or hole
			// Positive winding = counterclockwise = main polygon
			// Negative winding = clockwise = hole
			const w = winding(vertices)

			if (w > 0) {
				mainPolygons.push(vertices)
			} else {
				holes.push(vertices)
			}
		}

		// Create shapes from main polygons and their associated holes
		for (const mainPolygon of mainPolygons) {
			// Find holes that are inside this main polygon
			const associatedHoles: Vector2[][] = []
			for (const hole of holes) {
				if (this.isPolygonInside(mainPolygon, hole)) {
					associatedHoles.push(hole)
				}
			}

			// Assign the backing array instead of spreading: very large
			// contours (e.g. finely flattened text at large sizes) can
			// exceed spread-argument limits.
			const main = new Polygon()
			main.array = [...mainPolygon]
			shapes.push(
				new Shape(
					main,
					associatedHoles.map((hole) => {
						const holePolygon = new Polygon()
						holePolygon.array = [...hole]
						return holePolygon
					})
				)
			)
		}
		//assert.equal(shapes.reduce((acc, shape) => acc + shape.holes.length, 0), holes.length)

		return shapes
	}

	private isPolygonInside(outer: Vector2[], inner: Vector2[]): boolean {
		// Check if the inner polygon is inside the outer polygon
		// by testing if the first vertex of the inner polygon is inside the outer polygon
		if (inner.length === 0) return false

		const testPoint = inner[0]
		return this.pointInPolygon(testPoint, outer)
	}

	private pointInPolygon(point: Vector2, polygon: Vector2[]): boolean {
		let inside = false
		for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
			if (
				polygon[i].y > point.y !== polygon[j].y > point.y &&
				point.x <
					((polygon[j].x - polygon[i].x) * (point.y - polygon[i].y)) /
						(polygon[j].y - polygon[i].y) +
						polygon[i].x
			) {
				inside = !inside
			}
		}
		return inside
	}
}

// Helper function to convert AContour to Clipper2Contour
function toClipper2Contour(aContour: AContour): Clipper2Contour {
	if (aContour instanceof Clipper2Contour) return aContour
	if (!module) {
		throw new Error('Clipper2 module not initialized')
	}

	const pathsD = new module.PathsD()

	for (const shape of aContour) {
		// Main polygon
		const mainCoords: number[] = []
		for (const vertex of shape.polygon) {
			mainCoords.push(vertex.x, vertex.y)
		}
		const mainPath = module.MakePathD(mainCoords)
		pathsD.push_back(mainPath)

		// Holes
		for (const hole of shape.holes) {
			const holeCoords: number[] = []
			for (const vertex of hole) {
				holeCoords.push(vertex.x, vertex.y)
			}
			const holePath = module.MakePathD(holeCoords)
			pathsD.push_back(holePath)
		}
	}

	return new Clipper2Contour(pathsD)
}

/**
 * Internal union that works with Clipper2Contour directly
 * For chaining operations without round-trip conversion
 */
function union2Internal(
	contour1: Clipper2Contour,
	...contours: Clipper2Contour[]
): Clipper2Contour {
	if (!module) {
		throw new Error('Clipper2 module not initialized')
	}

	let result = contour1.pathsD

	for (const contour of contours) {
		const unionResult = module.UnionD(result, contour.pathsD, module.FillRule.EvenOdd, 2)
		result = unionResult
	}

	return new Clipper2Contour(result)
}

/**
 * Internal intersect that works with Clipper2Contour directly
 */
function intersect2Internal(
	contour1: Clipper2Contour,
	...contours: Clipper2Contour[]
): Clipper2Contour {
	if (!module) {
		throw new Error('Clipper2 module not initialized')
	}

	let result = contour1.pathsD

	for (const contour of contours) {
		const intersectResult = module.IntersectD(result, contour.pathsD, module.FillRule.EvenOdd, 2)
		result = intersectResult
	}

	return new Clipper2Contour(result)
}

/**
 * Internal subtract that works with Clipper2Contour directly
 */
function subtract2Internal(contour1: Clipper2Contour, contour2: Clipper2Contour): Clipper2Contour {
	if (!module) {
		throw new Error('Clipper2 module not initialized')
	}

	const result = module.DifferenceD(contour1.pathsD, contour2.pathsD, module.FillRule.EvenOdd, 2)

	return new Clipper2Contour(result)
}

/**
 * Internal hull that works with Clipper2Contour directly
 */
function hull2Internal(...contours: Clipper2Contour[]): Clipper2Contour {
	if (!module) {
		throw new Error('Clipper2 module not initialized')
	}

	const allPaths = new module.PathsD()
	for (const contour of contours) {
		for (let i = 0; i < contour.pathsD.size(); i++) {
			allPaths.push_back(contour.pathsD.get(i))
		}
	}

	const result = module.UnionSelfD(allPaths, module.FillRule.EvenOdd, 2)
	return new Clipper2Contour(result)
}

function union2(contour1: AContour, ...contours: AContour[]): AContour {
	// Convert first contour
	let result = toClipper2Contour(contour1)

	// Convert remaining contours and perform union internally
	const clipperContours = contours.map(toClipper2Contour)
	result = union2Internal(result, ...clipperContours)

	// Only convert back at the end
	return result
}

function intersect2(contour1: AContour, ...contours: AContour[]): AContour {
	let result = toClipper2Contour(contour1)
	const clipperContours = contours.map(toClipper2Contour)
	result = intersect2Internal(result, ...clipperContours)
	return result
}

function subtract2(contour1: AContour, contour2: AContour): AContour {
	const clipperContour1 = toClipper2Contour(contour1)
	const clipperContour2 = toClipper2Contour(contour2)
	const result = subtract2Internal(clipperContour1, clipperContour2)
	return result
}

function hull2(contour1: AContour, ...contours: AContour[]): AContour {
	const clipperContours = [contour1, ...contours].map(toClipper2Contour)
	const result = hull2Internal(...clipperContours)
	return result
}

function offset2(contour: AContour, delta: number): AContour {
	if (!module) {
		throw new Error('Clipper2 module not initialized')
	}

	const clipperContour = toClipper2Contour(contour)
	const result = module.InflatePathsD(
		clipperContour.pathsD,
		delta,
		module.JoinType.Miter,
		module.EndType.Polygon,
		2.0, // miter limit
		0.25, // arc tolerance (unused for miter joins)
		2 // decimal precision
	)
	return new Clipper2Contour(result)
}

function vectorIntersect(vA: [Vector2, Vector2], vB: [Vector2, Vector2]): boolean {
	// Create two line segments as PathD objects
	const lineA = module.MakePathD([vA[0].x, vA[0].y, vA[1].x, vA[1].y])
	const lineB = module.MakePathD([vB[0].x, vB[0].y, vB[1].x, vB[1].y])

	// Create PathsD containers for the lines
	const pathsA = new module.PathsD()
	pathsA.push_back(lineA)
	const pathsB = new module.PathsD()
	pathsB.push_back(lineB)

	// Use Clipper2's intersection to check if lines intersect
	const result = module.IntersectD(pathsA, pathsB, module.FillRule.EvenOdd, 2)

	// If there's any intersection result, the lines intersect
	return result.size() > 0
}

// Override non-abstract methods to use Clipper2's more robust operations
function inPolygon(point: Vector2, polygon: APolygon): boolean {
	// Create a tiny circle around the point and check if it intersects with the polygon
	const pointPath = module.MakePathD([
		point.x,
		point.y,
		point.x + 0.001,
		point.y,
		point.x,
		point.y + 0.001,
	])
	const clipperPolygon = Clipper2Polygon.from(polygon)

	// Use intersection to check if point is inside
	const pointPaths = new module.PathsD()
	pointPaths.push_back(pointPath)
	const polygonPaths = new module.PathsD()
	polygonPaths.push_back(clipperPolygon.pathD)

	const result = module.IntersectD(pointPaths, polygonPaths, module.FillRule.EvenOdd, 2)

	return result.size() > 0
}

function polygonIntersect(p1: APolygon, p2: APolygon): boolean {
	const clipperPolygon1 = Clipper2Polygon.from(p1)
	const clipperPolygon2 = Clipper2Polygon.from(p2)

	// Use intersection to check if polygons overlap
	const paths1 = new module.PathsD()
	paths1.push_back(clipperPolygon1.pathD)
	const paths2 = new module.PathsD()
	paths2.push_back(clipperPolygon2.pathD)

	const result = module.IntersectD(paths1, paths2, module.FillRule.EvenOdd, 2)

	return result.size() > 0
}

function distinctPolygons(polygons: APolygon[]): boolean {
	// Check all pairs of polygons for intersection
	for (let i = 0; i < polygons.length; i++) {
		for (let j = i + 1; j < polygons.length; j++) {
			const clipperPolygon1 = Clipper2Polygon.from(polygons[i])
			const clipperPolygon2 = Clipper2Polygon.from(polygons[j])

			const paths1 = new module.PathsD()
			paths1.push_back(clipperPolygon1.pathD)
			const paths2 = new module.PathsD()
			paths2.push_back(clipperPolygon2.pathD)

			const result = module.IntersectD(paths1, paths2, module.FillRule.EvenOdd, 2)

			if (result.size() > 0) {
				return false // Found intersection, polygons are not distinct
			}
		}
	}
	return true // No intersections found, polygons are distinct
}

const isNode =
	typeof process !== 'undefined' && process.versions != null && process.versions.node != null

export default async () => {
	try {
		// Explicit .js extension so the specifier also resolves under plain
		// Node ESM (the bundled CLI), where extensionless subpaths fail.
		const wasm = (await import('clipper2-wasm/dist/es/clipper2z.js')) as any
		const Clipper2ZFactory = wasm.default as Clipper2ZFactoryFunction

		// Hosts serving the wasm from a versioned/non-root path (e.g. the
		// press documentation demos, which publish hashed immutable assets)
		// may set `globalThis.__TSCULPT_CLIPPER_WASM__` before registration;
		// the default remains the root-absolute public path.
		const wasmPath =
			typeof (globalThis as any).__TSCULPT_CLIPPER_WASM__ === 'string'
				? (globalThis as any).__TSCULPT_CLIPPER_WASM__
				: '/clipper2z.wasm'
		let wasmBinaryNode: ArrayBuffer | undefined
		if (isNode) {
			// Under Node (e.g. the bundled CLI), resolve the shipped wasm via
			// require.resolve. Prefer __filename (present in esbuild CJS
			// bundles, where import.meta.url is an empty object); fall back to
			// import.meta.url under plain ESM. Loaded dynamically so browser
			// builds never pull in node:module.
			const { createRequire } = await import('node:module')
			const req =
				(globalThis as any).require ??
				createRequire(
					typeof __filename !== 'undefined' ? __filename : new URL(import.meta.url).pathname
				)
			// Emscripten code here is web-targeted (ENVIRONMENT_IS_WEB): it loads
			// the wasm via fetch(), which cannot read file:// URLs under Node.
			// Supply the bytes directly so no fetch is needed.
			const { readFileSync } = await import('node:fs')
			const wasmBytes = readFileSync(req.resolve('clipper2-wasm/dist/es/clipper2z.wasm'))
			wasmBinaryNode = wasmBytes.buffer.slice(
				wasmBytes.byteOffset,
				wasmBytes.byteOffset + wasmBytes.byteLength
			) as ArrayBuffer
		}

		module = await Clipper2ZFactory({
			...(wasmBinaryNode ? { wasmBinary: wasmBinaryNode } : {}),
			locateFile: () => {
				// In a browser environment, the WASM file should be in the public directory.
				return wasmPath
			},
		})
	} catch (error) {
		console.error(error)
		throw new Error('Failed to initialize Clipper2')
	}
	return {
		union2,
		intersect2,
		subtract2,
		hull2,
		offset2,
		vectorIntersect,
		inPolygon,
		polygonIntersect,
		distinctPolygons,
	} satisfies Partial<Algorithms>
}
