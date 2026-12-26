import { epsilon } from './math'
import type { Vector } from './types/bunches'
import { Vector3 } from './types/bunches'
export class VectorMap<V extends Vector> {
	private mapped = new Map<string, number>()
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

	// Quantize coordinates to a grid of size epsilon.
	// Uses string key to avoid JavaScript 32-bit bitwise truncation.
	private key(v: V): string {
		const [x, y, z] = this.getComponents(v)
		const qx = Math.round(x / epsilon)
		const qy = Math.round(y / epsilon)
		const qz = Math.round(z / epsilon)
		return `${qx},${qy},${qz}`
	}

	index(v: V): number {
		const k = this.key(v)
		if (!this.mapped.has(k)) {
			this.mapped.set(k, this.vectors.length)
			const [x, y, z] = this.getComponents(v)
			const qx = Math.round(x / epsilon) * epsilon
			const qy = Math.round(y / epsilon) * epsilon
			const qz = Math.round(z / epsilon) * epsilon

			// Always create a new Vector3 instance (supports both [i] and .x/.y/.z access)
			this.vectors.push(new Vector3(qx, qy, qz) as unknown as V)
		}
		return this.mapped.get(k)!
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
			const k = this.key(vector)
			if (!this.mapped.has(k)) this.mapped.set(k, this.vectors.length)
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
