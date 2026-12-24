import { expect } from 'vitest'
import { algorithmModules } from '../algorithms/registry'
import type { AMesh } from '../core/types'

/** The static runtime registry (name → service), as consumed by worker/CLI. */
export const runtimeAlgorithms = algorithmModules as unknown as Record<
	string,
	Record<string, unknown>
>

export interface Bounds {
	minX: number
	maxX: number
	minY: number
	maxY: number
	minZ: number
	maxZ: number
}

export function bounds(mesh: AMesh): Bounds {
	let minX = Number.POSITIVE_INFINITY
	let maxX = Number.NEGATIVE_INFINITY
	let minY = Number.POSITIVE_INFINITY
	let maxY = Number.NEGATIVE_INFINITY
	let minZ = Number.POSITIVE_INFINITY
	let maxZ = Number.NEGATIVE_INFINITY
	for (const v of mesh.vectors) {
		minX = Math.min(minX, v.x)
		maxX = Math.max(maxX, v.x)
		minY = Math.min(minY, v.y)
		maxY = Math.max(maxY, v.y)
		minZ = Math.min(minZ, v.z)
		maxZ = Math.max(maxZ, v.z)
	}
	return { minX, maxX, minY, maxY, minZ, maxZ }
}

/**
 * Signed volume via the divergence theorem. Positive for outward-wound
 * closed meshes; ~0 for open/degenerate output. Analytic fixtures below
 * assert on this rather than raw face counts (CSG backends subdivide).
 */
export function signedVolume(mesh: AMesh): number {
	let volume = 0
	for (const face of mesh.faces) {
		const a = mesh.vectors[face[0]]
		const b = mesh.vectors[face[1]]
		const c = mesh.vectors[face[2]]
		if (!a || !b || !c) continue
		volume +=
			(a.x * (b.y * c.z - b.z * c.y) -
				a.y * (b.x * c.z - b.z * c.x) +
				a.z * (b.x * c.y - b.y * c.x)) /
			6
	}
	return volume
}

/** Number of distinct vertices referenced by faces. */
export function referencedVertexCount(mesh: AMesh): number {
	const referenced = new Set<number>()
	for (const face of mesh.faces) for (const i of face) referenced.add(i)
	return referenced.size
}

/**
 * Volume of the axis-aligned box spanned by `mesh`'s bounds. CSG results
 * may internally subdivide faces (BSP splits), so face counts vary between
 * backends; extents and total volume are the stable analytic fixtures.
 */
export function boundsVolume(mesh: AMesh): number {
	const b = bounds(mesh)
	return (b.maxX - b.minX) * (b.maxY - b.minY) * (b.maxZ - b.minZ)
}

export function expectBounds(mesh: AMesh, expected: Partial<Bounds>, digits = 3): void {
	const b = bounds(mesh)
	for (const [key, value] of Object.entries(expected)) {
		if (value === undefined) continue
		expect(b[key as keyof Bounds]).toBeCloseTo(value, digits)
	}
}

export function expectVolume(mesh: AMesh, expected: number, digits = 2): void {
	expect(Math.abs(signedVolume(mesh))).toBeCloseTo(Math.abs(expected), digits)
}
