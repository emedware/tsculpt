declare module 'ts-csg-wasm' {
	type Vector3 = {
		x: number
		y: number
		z: number
	}

	type Polygon = {
		vertices: Vector3[]
	}

	type BspNode = {
		polygons: Polygon[]
		front?: BspNode
		back?: BspNode
	}

	export class CSG {
		polygons: Polygon[]

		static fromPolygons(polygons: Polygon[]): CSG
		toBsp(): BspNode
		union(csg: CSG): CSG
		subtract(csg: CSG): CSG
		intersect(csg: CSG): CSG
	}

	export interface TsCsgModule extends EmscriptenModule {
		CSG: typeof CSG
	}

	export type TsCsgFactoryFunction = (options?: any) => Promise<TsCsgModule>
	export default TsCsgFactoryFunction
}

declare module 'ts-extrude-wasm' {
	type Vector2 = {
		x: number
		y: number
	}

	type Contour = Vector2[]

	type ExtrusionOptions = {
		depth: number
		twist?: number
		twistSteps?: number
	}

	type ExtrusionResult = {
		vertices: Float32Array
		indices: Uint32Array
	}

	export function extrude(contours: Contour[], options: ExtrusionOptions): ExtrusionResult

	export interface TsExtrudeModule extends EmscriptenModule {
		extrude: typeof extrude
	}

	export type TsExtrudeFactoryFunction = (options?: any) => Promise<TsExtrudeModule>
	export default TsExtrudeFactoryFunction
}

declare module 'ts-math-wasm' {
	export class Vector2 {
		x: number
		y: number
		constructor(x: number, y: number)
		add(v: Vector2): Vector2
		subtract(v: Vector2): Vector2
		multiply(scalar: number): Vector2
		divide(scalar: number): Vector2
		length(): number
		normalize(): Vector2
	}

	export class Vector3 {
		x: number
		y: number
		z: number
		constructor(x: number, y: number, z: number)
		add(v: Vector3): Vector3
		subtract(v: Vector3): Vector3
		multiply(scalar: number): Vector3
		divide(scalar: number): Vector3
		length(): number
		normalize(): Vector3
		cross(v: Vector3): Vector3
		dot(v: Vector3): number
	}

	export interface TsMathModule extends EmscriptenModule {
		Vector2: typeof Vector2
		Vector3: typeof Vector3
		transform_vector(x: number, y: number, z: number, ...matrix: number[]): [number, number, number]
		cross_product(
			ax: number,
			ay: number,
			az: number,
			bx: number,
			by: number,
			bz: number
		): [number, number, number]
		normalize(x: number, y: number, z: number): [number, number, number]
		dot_product(ax: number, ay: number, az: number, bx: number, by: number, bz: number): number
		distance(ax: number, ay: number, az: number, bx: number, by: number, bz: number): number
	}

	export type TsMathFactoryFunction = (options?: any) => Promise<TsMathModule>
	export default TsMathFactoryFunction
}
