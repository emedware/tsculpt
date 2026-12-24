import type { TsMathFactoryFunction, TsMathModule } from 'ts-math-wasm'

let module: TsMathModule | null = null

async function ensureTsMathInitialized(): Promise<TsMathModule> {
	if (module) return module

	const wasmModule = (await import('ts-math-wasm')) as unknown as {
		default: TsMathFactoryFunction
	} & TsMathModule
	const tsMathModule = wasmModule.default

	if (typeof process !== 'undefined' && process.versions?.node) {
		// Mirror ts-csg/ts-extrude: wasm-pack web glue resolves the .wasm via
		// new URL(..., import.meta.url) + fetch(), unavailable under Node.
		// Pass the bytes directly so the real backend also runs in Node tests/CLI.
		const { readFileSync } = await import('node:fs')
		const { createRequire } = await import('node:module')
		const req =
			(globalThis as any).require ??
			createRequire(
				typeof __filename !== 'undefined' ? __filename : new URL(import.meta.url).pathname
			)
		const bytes = readFileSync(req.resolve('ts-math-wasm/ts_math_bg.wasm'))
		await tsMathModule({
			module_or_path: bytes.buffer.slice(
				bytes.byteOffset,
				bytes.byteOffset + bytes.byteLength
			) as ArrayBuffer,
		})
	} else {
		await tsMathModule({
			locateFile: () => 'ts-math-wasm/ts_math_bg.wasm',
		})
	}
	// Keep the JS wrapper exports, not init()'s return value: wasm-pack's web
	// init resolves to the raw WASM instance exports, whose array-returning
	// functions take a retptr and return a bare pointer instead of an array
	// (see ts-extrude.ts). The module namespace functions do the unwrapping.
	module = wasmModule

	return module
}

export async function transformVector(
	x: number,
	y: number,
	z: number,
	matrix: [
		number,
		number,
		number,
		number,
		number,
		number,
		number,
		number,
		number,
		number,
		number,
		number,
		number,
		number,
		number,
		number,
	]
): Promise<[number, number, number]> {
	const mod = await ensureTsMathInitialized()
	const result = mod.transform_vector(x, y, z, ...matrix)
	return [result[0], result[1], result[2]]
}

export async function crossProduct(
	ax: number,
	ay: number,
	az: number,
	bx: number,
	by: number,
	bz: number
): Promise<[number, number, number]> {
	const mod = await ensureTsMathInitialized()
	const result = mod.cross_product(ax, ay, az, bx, by, bz)
	return [result[0], result[1], result[2]]
}

export async function normalize(
	x: number,
	y: number,
	z: number
): Promise<[number, number, number]> {
	const mod = await ensureTsMathInitialized()
	const result = mod.normalize(x, y, z)
	return [result[0], result[1], result[2]]
}

export async function dotProduct(
	ax: number,
	ay: number,
	az: number,
	bx: number,
	by: number,
	bz: number
): Promise<number> {
	const mod = await ensureTsMathInitialized()
	return mod.dot_product(ax, ay, az, bx, by, bz)
}

export async function distance(
	ax: number,
	ay: number,
	az: number,
	bx: number,
	by: number,
	bz: number
): Promise<number> {
	const mod = await ensureTsMathInitialized()
	return mod.distance(ax, ay, az, bx, by, bz)
}

export default {
	transformVector,
	crossProduct,
	normalize,
	dotProduct,
	distance,
}
