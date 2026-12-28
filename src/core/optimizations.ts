import { epsilon } from './math'
import type { Vector } from './types/bunches'
import { Vector3 } from './types/bunches'
export class VectorMap<V extends Vector> {
	// Nested numeric maps keyed by the quantized coordinates (qx -> qy -> qz).
	// Collision-safe wherever q = round(coord/epsilon) is finite (no packing
	// range limit; beyond |coord| ≳ 1.8e302 q overflows to ±Infinity and
	// distinct coordinates collapse, exactly as the retired string key did).
	// See press/docs/geometry-backend-optimizations.md for the measurement that
	// retired the string key and the single-number packed prototype.
	private mapped = new Map<number, Map<number, Map<number, number>>>()
	public readonly vectors = [] as V[]

	// Helper to get vector components from either tuple or object format
	private getComponents(v: V): [number, number, number] {
		// Handle object-based vectors (e.g., {x, y, z})
		if (typeof v === 'object' && v !== null && 'x' in v) {
			const obj = v as { x?: number; y?: number; z?: number }
			return [obj.x ?? 0, obj.y ?? 0, obj.z ?? 0]
		}
		// Handle tuple-based vectors (e.g., [x, y, z])
		return [v[0] ?? 0, v[1] ?? 0, v[2] ?? 0]
	}

	// Quantized grid coordinates: round(coord / epsilon) per axis. Nested
	// numeric keys keep full double precision (no 32-bit truncation, no
	// string formatting), and Map's SameValueZero makes -0 and 0 coincide
	// exactly as the old string key did.
	private quantized(v: V): [number, number, number] {
		const [x, y, z] = this.getComponents(v)
		return [Math.round(x / epsilon), Math.round(y / epsilon), Math.round(z / epsilon)]
	}

	private lookup(qx: number, qy: number, qz: number): number | undefined {
		return this.mapped.get(qx)?.get(qy)?.get(qz)
	}

	private store(qx: number, qy: number, qz: number, index: number): void {
		let byY = this.mapped.get(qx)
		if (!byY) {
			byY = new Map()
			this.mapped.set(qx, byY)
		}
		let byZ = byY.get(qy)
		if (!byZ) {
			byZ = new Map()
			byY.set(qy, byZ)
		}
		byZ.set(qz, index)
	}

	index(v: V): number {
		const [qx, qy, qz] = this.quantized(v)
		const existing = this.lookup(qx, qy, qz)
		if (existing !== undefined) return existing
		const index = this.vectors.length
		this.store(qx, qy, qz, index)
		// Always create a new Vector3 instance (supports both [i] and .x/.y/.z access)
		this.vectors.push(new Vector3(qx * epsilon, qy * epsilon, qz * epsilon) as unknown as V)
		return index
	}
	/**
	 * Register vectors that are already stored verbatim, without quantization
	 * or deduplication, while keeping the lookup index in sync. Used for meshes
	 * whose topology must be preserved exactly (e.g. Laplacian smoothing): the
	 * stored vectors are left untouched, `size()` counts them all, and
	 * `index()` resolves an existing vector instead of appending a renumbered
	 * copy. Vectors sharing an epsilon key (collapsed geometry) map to the
	 * first one.
	 */
	adopt(vectors: readonly V[]): void {
		for (const vector of vectors) {
			const index = this.vectors.length
			const [qx, qy, qz] = this.quantized(vector)
			if (this.lookup(qx, qy, qz) === undefined) this.store(qx, qy, qz, index)
			this.vectors.push(vector)
		}
	}
	face(a: V, b: V, c: V): [number, number, number] {
		return [this.index(a), this.index(b), this.index(c)]
	}
	size(): number {
		return this.vectors.length
	}
}

export function dicotomic<T>(
	items: T[],
	item: T,
	isASmallerThanB: (a: T, b: T) => boolean = (a, b) => a < b
): number {
	// Find the largest index i such that items[i] <= item, according to comparator
	let lo = 0
	let hi = items.length - 1
	while (lo <= hi) {
		const mid = (lo + hi) >> 1
		// items[mid] <= item  <=>  !(item < items[mid])
		if (!isASmallerThanB(item, items[mid])) {
			lo = mid + 1
		} else {
			hi = mid - 1
		}
	}
	// hi is now the last index where items[hi] <= item; may be -1 if all items > item
	return hi
}
