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

/** Squared distance from `p` to the closest point on `mesh`'s surface. */
export function distanceToSurface(mesh: AMesh, p: { x: number; y: number; z: number }): number {
	const dot = (a: any, b: any) => a.x * b.x + a.y * b.y + a.z * b.z
	const sub = (a: any, b: any) => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z })
	const add = (a: any, b: any) => ({ x: a.x + b.x, y: a.y + b.y, z: a.z + b.z })
	const scale = (a: any, s: number) => ({ x: a.x * s, y: a.y * s, z: a.z * s })
	let best = Number.POSITIVE_INFINITY
	for (const face of mesh.faces) {
		const a = mesh.vectors[face[0]]
		const b = mesh.vectors[face[1]]
		const c = mesh.vectors[face[2]]
		const ab = sub(b, a)
		const ac = sub(c, a)
		const ap = sub(p, a)
		const d1 = dot(ab, ap)
		const d2 = dot(ac, ap)
		let closest: any
		if (d1 <= 0 && d2 <= 0) {
			closest = a
		} else {
			const bp = sub(p, b)
			const d3 = dot(ab, bp)
			const d4 = dot(ac, bp)
			if (d3 >= 0 && d4 <= d3) {
				closest = b
			} else {
				const vc = d1 * d4 - d3 * d2
				if (vc <= 0 && d1 >= 0 && d3 <= 0) {
					closest = add(a, scale(ab, d1 / (d1 - d3)))
				} else {
					const cp = sub(p, c)
					const d5 = dot(ab, cp)
					const d6 = dot(ac, cp)
					if (d6 >= 0 && d5 <= d6) {
						closest = c
					} else {
						const vb = d5 * d2 - d1 * d6
						if (vb <= 0 && d2 >= 0 && d6 <= 0) {
							closest = add(a, scale(ac, d2 / (d2 - d6)))
						} else {
							const va = d3 * d6 - d5 * d4
							if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
								const w = (d4 - d3) / (d4 - d3 + (d5 - d6))
								closest = add(b, scale(sub(c, b), w))
							} else {
								const denom = 1 / (va + vb + vc)
								closest = add(a, add(scale(ab, vb * denom), scale(ac, vc * denom)))
							}
						}
					}
				}
			}
		}
		const dx = p.x - closest.x
		const dy = p.y - closest.y
		const dz = p.z - closest.z
		best = Math.min(best, Math.hypot(dx, dy, dz))
	}
	return best
}
