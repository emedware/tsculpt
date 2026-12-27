import { describe, expect, it } from 'vitest'
import { bezier } from './curves'
import { linearExtrudeBase, rotateExtrudeBase } from './extrusions'
import { cylinder, ellipsoid, sphere, torus, tube } from './geometries'
import { withGlobals } from './globals'
import { annulus, capsule, circle, ellipse, ringSector, roundedRectangle, square } from './shapes'
import { resolveSegmentCount, resolveSubdivisions } from './tessellation'
import { v2, v3 } from './types'
import { Contour, Polygon } from './types/contour'

const circleSegments = (c: any) => c[0].polygon.length

/** Points of the first outer polygon of a contour. */
const outerPts = (c: any) => c[0].polygon.array as any[]

function minEdgeLength(pts: any[], closed = true): number {
	let m = Number.POSITIVE_INFINITY
	const n = closed ? pts.length : pts.length - 1
	for (let i = 0; i < n; i++) {
		const a = pts[i]
		const b = pts[(i + 1) % pts.length]
		m = Math.min(m, Math.hypot(b.x - a.x, b.y - a.y))
	}
	return m
}

/** Largest angle between consecutive edges of a closed polygon. */
function maxChordTurn(pts: any[]): number {
	let m = 0
	const n = pts.length
	for (let i = 0; i < n; i++) {
		const a = pts[(i - 1 + n) % n]
		const b = pts[i]
		const c = pts[(i + 1) % n]
		const v1x = b.x - a.x
		const v1y = b.y - a.y
		const v2x = c.x - b.x
		const v2y = c.y - b.y
		const l1 = Math.hypot(v1x, v1y)
		const l2 = Math.hypot(v2x, v2y)
		if (l1 === 0 || l2 === 0) continue
		const turn = Math.acos(Math.min(1, Math.max(-1, (v1x * v2x + v1y * v2y) / (l1 * l2))))
		if (turn > m) m = turn
	}
	return m
}

/** Shortest mesh edge over all faces (faces index into vectors). */
function minMeshEdge(mesh: any): number {
	let m = Number.POSITIVE_INFINITY
	const seen = new Set<string>()
	for (const f of mesh.faces) {
		for (let i = 0; i < 3; i++) {
			const ia = f[i]
			const ib = f[(i + 1) % 3]
			const key = ia < ib ? `${ia}-${ib}` : `${ib}-${ia}`
			if (seen.has(key)) continue
			seen.add(key)
			const a = mesh.vectors[ia]
			const b = mesh.vectors[ib]
			m = Math.min(m, Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z))
		}
	}
	return m
}

/** Largest chord sagitta over all mesh edges for a sphere of radius r. */
function maxSphereSagitta(mesh: any, r: number): number {
	let m = 0
	const seen = new Set<string>()
	for (const f of mesh.faces) {
		for (let i = 0; i < 3; i++) {
			const ia = f[i]
			const ib = f[(i + 1) % 3]
			const key = ia < ib ? `${ia}-${ib}` : `${ib}-${ia}`
			if (seen.has(key)) continue
			seen.add(key)
			const a = mesh.vectors[ia]
			const b = mesh.vectors[ib]
			const cos = (a.x * b.x + a.y * b.y + a.z * b.z) / (r * r)
			const theta = Math.acos(Math.min(1, Math.max(-1, cos)))
			m = Math.max(m, r * (1 - Math.cos(theta / 2)))
		}
	}
	return m
}

/** Ring angles of a rotateExtrude mesh whose profile points all have x > 0. */
function rotateRingAngles(mesh: any): number[] {
	// WASM vertices are float32, so points on one ring give angles differing
	// by ~1e-7; cluster angles within 1e-6 into a single ring.
	const raw = mesh.vectors
		.map((v: any) => Math.atan2(-v.x, v.z))
		.sort((a: number, b: number) => a - b)
	const clusters: number[][] = []
	for (const a of raw) {
		const last = clusters[clusters.length - 1]
		if (last && a - last[last.length - 1] < 1e-6) last.push(a)
		else clusters.push([a])
	}
	return clusters.map((c) => c.reduce((s, a) => s + a, 0) / c.length)
}

describe('shared resolver', () => {
	const base = {
		grainEstimate: 10,
		structuralMinimum: 8,
		sweepAngle: 2 * Math.PI,
		curvatureRadius: 10,
		referenceLength: 2 * Math.PI * 10,
		tolerance: 0,
		angleTolerance: 0,
		minEdgeLength: 0,
	}
	it('returns the grain estimate unchanged with all controls disabled', () => {
		expect(resolveSegmentCount(base)).toBe(10)
	})
	it('explicit segments overrides every control', () => {
		expect(resolveSegmentCount({ ...base, explicit: 4, tolerance: 0.001, minEdgeLength: 5 })).toBe(
			4
		)
	})
	it('takes the largest requirement', () => {
		const byTolerance = resolveSegmentCount({ ...base, tolerance: 0.1 })
		const byAngle = resolveSegmentCount({ ...base, angleTolerance: Math.PI / 8 })
		const both = resolveSegmentCount({ ...base, tolerance: 0.1, angleTolerance: Math.PI / 8 })
		expect(both).toBe(Math.max(byTolerance, byAngle))
		expect(byAngle).toBe(16)
	})
	it('caps by minEdgeLength down to the structural minimum', () => {
		expect(resolveSegmentCount({ ...base, grainEstimate: 100, minEdgeLength: 2 })).toBe(31)
		expect(
			resolveSegmentCount({
				...base,
				grainEstimate: 8,
				referenceLength: 2 * Math.PI * 0.2,
				minEdgeLength: 5,
			})
		).toBe(8)
	})
	it('minChordRadius uses the chord relation, not arc length', () => {
		// r=10, minEdge=π: arc cap would allow 20 (chord 3.129 < π);
		// chord cap floor(π/asin(π/20)) = 19 keeps every chord ≥ π.
		expect(
			resolveSegmentCount({
				...base,
				grainEstimate: 100,
				minChordRadius: 10,
				minEdgeLength: Math.PI,
			})
		).toBe(19)
	})
	it('angleTurnFactor scales the angle requirement (non-circular tangent rate)', () => {
		expect(
			resolveSegmentCount({ ...base, angleTolerance: Math.PI / 8, angleTurnFactor: 100 })
		).toBeGreaterThanOrEqual(1600)
	})
	it('treats negative and non-finite controls as disabled', () => {
		for (const bad of [-1, Number.NaN, Number.POSITIVE_INFINITY]) {
			expect(
				resolveSegmentCount({ ...base, tolerance: bad, angleTolerance: bad, minEdgeLength: bad })
			).toBe(10)
		}
	})
	it('subdivisions: disabled returns grain estimate, minEdgeLength caps to 0', () => {
		expect(resolveSubdivisions({ grainEstimate: 3, radius: 2 })).toBe(3)
		expect(resolveSubdivisions({ grainEstimate: 3, radius: 2, minEdgeLength: 100 })).toBe(0)
		expect(resolveSubdivisions({ grainEstimate: 3, radius: 2, angleTolerance: -1 })).toBe(3)
		expect(
			resolveSubdivisions({ grainEstimate: 3, radius: 2, explicit: 1, angleTolerance: 0.01 })
		).toBe(1)
	})
})

describe('2D shapes with tessellation controls', () => {
	it('circle sagitta stays within tolerance', async () => {
		await withGlobals(
			() => {
				const pts = circle({ radius: 10 })[0].polygon.array as any[]
				const n = pts.length
				for (let i = 0; i < n; i++) {
					const a = pts[i]
					const b = pts[(i + 1) % n]
					const chord = Math.hypot(b.x - a.x, b.y - a.y)
					const sagitta = 10 - Math.sqrt(Math.max(0, 100 - (chord / 2) ** 2))
					expect(sagitta).toBeLessThanOrEqual(0.1 + 1e-9)
				}
			},
			{ tolerance: 0.1 }
		)
	})

	it('angleTolerance PI/8 gives at least 16 circle segments, largest requirement wins', async () => {
		await withGlobals(
			() => {
				expect(circleSegments(circle({ radius: 10 }))).toBeGreaterThanOrEqual(16)
			},
			{ angleTolerance: Math.PI / 8 }
		)
		const n = await withGlobals(() => circleSegments(circle({ radius: 10 })), {
			tolerance: 0.1,
			angleTolerance: Math.PI / 8,
		})
		const tolOnly = await withGlobals(() => circleSegments(circle({ radius: 10 })), {
			tolerance: 0.1,
		})
		const angOnly = await withGlobals(() => circleSegments(circle({ radius: 10 })), {
			angleTolerance: Math.PI / 8,
		})
		expect(n).toBe(Math.max(tolOnly, angOnly))
	})

	it('minEdgeLength caps a radius-10 circle at 31 and keeps structural minimum for tiny circles', async () => {
		await withGlobals(
			() => {
				const pts = circle({ radius: 10 })[0].polygon.array as any[]
				expect(pts.length).toBeLessThanOrEqual(31)
				for (let i = 0; i < pts.length; i++) {
					const a = pts[i]
					const b = pts[(i + 1) % pts.length]
					expect(Math.hypot(b.x - a.x, b.y - a.y)).toBeGreaterThanOrEqual(2 - 1e-9)
				}
				expect(circleSegments(circle({ radius: 0.2 }))).toBe(8)
			},
			{ minEdgeLength: 2 }
		)
		await withGlobals(
			() => {
				expect(circleSegments(circle({ radius: 0.2 }))).toBe(8)
			},
			{ minEdgeLength: 5 }
		)
	})

	it('explicit segments wins and defaults are unchanged', async () => {
		await withGlobals(
			() => {
				expect(circleSegments(circle({ radius: 10, segments: 4 }))).toBe(4)
			},
			{ tolerance: 0.001 }
		)
		const def = circleSegments(circle({ radius: 10 }))
		const invalid = await withGlobals(() => circleSegments(circle({ radius: 10 })), {
			tolerance: -1,
			angleTolerance: Number.NaN,
			minEdgeLength: Number.POSITIVE_INFINITY,
		})
		expect(invalid).toBe(def)
	})
})

describe('curves with tolerance', () => {
	it('cubic Bezier span midpoints lie within tolerance of their chords', async () => {
		const ctrl = [v2(0, 0), v2(0, 1), v2(1, 1), v2(1, 0)]
		const at = (t: number) => {
			const u = 1 - t
			return {
				x:
					u ** 3 * ctrl[0].x +
					3 * u * u * t * ctrl[1].x +
					3 * u * t * t * ctrl[2].x +
					t ** 3 * ctrl[3].x,
				y:
					u ** 3 * ctrl[0].y +
					3 * u * u * t * ctrl[1].y +
					3 * u * t * t * ctrl[2].y +
					t ** 3 * ctrl[3].y,
			}
		}
		await withGlobals(
			() => {
				const pts = bezier(ctrl)[0].polygon.array as any[]
				const total = pts.length - 1
				expect(total).toBeGreaterThan(2)
				for (let i = 0; i < total; i++) {
					const mid = at((i + 0.5) / total)
					const a = pts[i]
					const b = pts[i + 1]
					const deviation = Math.hypot(mid.x - (a.x + b.x) / 2, mid.y - (a.y + b.y) / 2)
					expect(deviation).toBeLessThanOrEqual(0.05 + 1e-9)
				}
			},
			{ tolerance: 0.05 }
		)
	})

	it('explicit segments still wins for curves', async () => {
		await withGlobals(
			() => {
				const pts = bezier([v2(0, 0), v2(0, 1), v2(1, 1), v2(1, 0)], { segments: 3 })[0].polygon
					.array as any[]
				expect(pts.length).toBe(4)
			},
			{ tolerance: 0.0001 }
		)
	})
})

describe('fillet arcs with tessellation controls', () => {
	const squarePolygon = () => new Polygon(v2(0, 0), v2(2, 0), v2(2, 2), v2(0, 2))
	it('tolerance/angleTolerance refine arc vertices and explicit segments wins', async () => {
		const plain = squarePolygon().fillet(0.5)
		const refined = await withGlobals(() => squarePolygon().fillet(0.5), { tolerance: 0.01 })
		expect(refined.length).toBeGreaterThan(plain.length)
		const angled = await withGlobals(() => squarePolygon().fillet(0.5), {
			angleTolerance: Math.PI / 32,
		})
		expect(angled.length).toBeGreaterThan(plain.length)
		const explicit = await withGlobals(() => squarePolygon().fillet(0.5, 2), { tolerance: 0.0001 })
		expect(explicit.length).toBe(12)
	})
})

describe('3D primitives with tessellation controls', () => {
	it('angleTolerance and tolerance raise cylinder segments; minEdgeLength caps them', async () => {
		const plain = cylinder({ radius: 1 })
		// cylinder vertices = 2*segments + 2 centres
		const plainSegs = (plain.vectors.length - 2) / 2
		await withGlobals(
			() => {
				expect((cylinder({ radius: 1 }).vectors.length - 2) / 2).toBeGreaterThan(plainSegs)
			},
			{ angleTolerance: Math.PI / 64 }
		)
		await withGlobals(
			() => {
				const capped = (cylinder({ radius: 10 }).vectors.length - 2) / 2
				expect(capped).toBeLessThanOrEqual(Math.floor((2 * Math.PI * 10) / 2))
			},
			{ minEdgeLength: 2 }
		)
	})

	it('torus ring segments respond to angleTolerance', async () => {
		await withGlobals(
			() => {
				const m = torus({ radius: 2, thickness: 0.5, segments: 8 })
				// vertices = segments * ringSegments -> ringSegments >= 64 for PI/32
				expect(m.vectors.length / 8).toBeGreaterThanOrEqual(64)
			},
			{ angleTolerance: Math.PI / 32 }
		)
	})

	it('sphere subdivisions respond to angleTolerance and minEdgeLength caps to level 0', async () => {
		const plainFaces = sphere({ radius: 2 }).faces.length
		await withGlobals(
			() => {
				expect(sphere({ radius: 2 }).faces.length).toBeGreaterThan(plainFaces)
			},
			{ angleTolerance: 0.1 }
		)
		await withGlobals(
			() => {
				expect(sphere({ radius: 2 }).faces.length).toBe(20)
			},
			{ minEdgeLength: 100 }
		)
	})
})

describe('extrusions with tessellation controls', () => {
	it('twist with angleTolerance PI/16 samples at least 8 steps', async () => {
		const plain = await linearExtrudeBase(square({ size: 1 }), { height: 0.1, twist: Math.PI / 2 })
		const plainSteps = new Set((plain as any).vectors.map((v: any) => v.z)).size - 1
		const refined = await withGlobals(
			() => linearExtrudeBase(square({ size: 1 }), { height: 0.1, twist: Math.PI / 2 }),
			{ angleTolerance: Math.PI / 16 }
		)
		const steps = new Set((refined as any).vectors.map((v: any) => v.z)).size - 1
		expect(steps).toBeGreaterThanOrEqual(8)
		expect(steps).toBeGreaterThan(plainSteps)
	})

	it('minEdgeLength caps rotateExtrude rotation segments', async () => {
		const profile = circle({ radius: 10, segments: 8 })
		const plain = await rotateExtrudeBase(profile, { angle: Math.PI / 2 })
		await withGlobals(
			async () => {
				const cappedMesh: any = await rotateExtrudeBase(profile, { angle: Math.PI / 2 })
				// samples arrive as rings of the 8-gon profile
				expect(cappedMesh.vectors.length).toBeLessThan((plain as any).vectors.length)
			},
			{ minEdgeLength: 20 }
		)
	})
})

describe('round-1 regression: actual bounds on non-circular and inner runs', () => {
	it('ellipse chord turn stays within angleTolerance (worst tangent rate)', async () => {
		for (const radius of [v2(100, 1), v2(10, 1), v2(1, 10), v2(20, 3)]) {
			await withGlobals(
				() => {
					const pts = outerPts(ellipse({ radius }))
					expect(maxChordTurn(pts)).toBeLessThanOrEqual(Math.PI / 8 + 1e-9)
				},
				{ grain: 10000, angleTolerance: Math.PI / 8 }
			)
		}
	})

	it('circle chord cap is exact: minEdgeLength π on r=10 keeps every chord ≥ π', async () => {
		await withGlobals(
			() => {
				const pts = outerPts(circle({ radius: 10 }))
				expect(pts.length).toBeLessThanOrEqual(19)
				expect(minEdgeLength(pts)).toBeGreaterThanOrEqual(Math.PI - 1e-9)
			},
			{ minEdgeLength: Math.PI }
		)
	})

	it('ellipse minEdgeLength is governed by the minor axis', async () => {
		await withGlobals(
			() => {
				expect(minEdgeLength(outerPts(ellipse({ radius: v2(20, 5) })))).toBeGreaterThanOrEqual(
					2 - 1e-9
				)
			},
			{ minEdgeLength: 2 }
		)
		await withGlobals(
			() => {
				expect(minEdgeLength(outerPts(ellipse({ radius: v2(100, 10) })))).toBeGreaterThanOrEqual(
					5 - 1e-9
				)
			},
			{ minEdgeLength: 5 }
		)
	})

	it('annulus and tube minEdgeLength are governed by the inner radius', async () => {
		await withGlobals(
			() => {
				const ring: any = annulus({ inner: 3, outer: 10 })
				const hole: any = ring[0].holes[0]
				const innerPts = (hole.array ?? hole.polygon.array) as any[]
				expect(innerPts.length).toBeLessThanOrEqual(9)
				expect(minEdgeLength(innerPts)).toBeGreaterThanOrEqual(2 - 1e-9)
				const tm = tube({ inner: 3, outer: 10, height: 3 })
				expect(minMeshEdge(tm)).toBeGreaterThanOrEqual(2 - 1e-9)
			},
			{ minEdgeLength: 2 }
		)
	})

	it('ringSector minEdgeLength is governed by the inner arc', async () => {
		await withGlobals(
			() => {
				const pts = outerPts(ringSector({ inner: 3, outer: 10, start: 0, end: Math.PI }))
				expect(minEdgeLength(pts)).toBeGreaterThanOrEqual(2 - 1e-9)
			},
			{ minEdgeLength: 2 }
		)
	})

	it('capsule minEdgeLength is governed by the semicircle run', async () => {
		await withGlobals(
			() => {
				const pts = outerPts(capsule({ width: 50, height: 20 }))
				expect(minEdgeLength(pts)).toBeGreaterThanOrEqual(3 - 1e-9)
			},
			{ minEdgeLength: 3 }
		)
	})

	it('roundedRectangle minEdgeLength is governed by the smallest corner', async () => {
		await withGlobals(
			() => {
				const pts = outerPts(
					roundedRectangle({ size: v2(20, 20), radius: { tl: 1, tr: 5, br: 5, bl: 5 } })
				)
				expect(minEdgeLength(pts)).toBeGreaterThanOrEqual(0.5 - 1e-9)
			},
			{ minEdgeLength: 0.5 }
		)
	})

	it('rotateExtrude angleTolerance bounds the actual facet turn', async () => {
		const profile = Contour.from([v2(1, -1), v2(2, -1), v2(2, 1), v2(1, 1)])
		const plain: any = await rotateExtrudeBase(profile, { angle: Math.PI / 2 })
		const plainFacets = rotateRingAngles(plain).length - 1
		const refined: any = await withGlobals(
			() => rotateExtrudeBase(profile, { angle: Math.PI / 2 }),
			{
				angleTolerance: Math.PI / 32,
			}
		)
		const angles = rotateRingAngles(refined)
		const facets = angles.length - 1
		expect(facets).toBeGreaterThanOrEqual(16)
		expect(facets).toBeGreaterThan(plainFacets)
		for (let i = 1; i < angles.length; i++) {
			// 1e-6 slack for float32 WASM vertex coordinates.
			expect(angles[i] - angles[i - 1]).toBeLessThanOrEqual(Math.PI / 32 + 1e-6)
		}
	})

	it('rotateExtrude tolerance bounds the actual facet sagitta; defaults unchanged', async () => {
		const profile = Contour.from([v2(1, -1), v2(2, -1), v2(2, 1), v2(1, 1)])
		const plain: any = await rotateExtrudeBase(profile, { angle: Math.PI / 2 })
		// Legacy default: grain estimate 9 samples -> 8 facets, unchanged.
		expect(rotateRingAngles(plain).length - 1).toBe(8)
		const refined: any = await withGlobals(
			() => rotateExtrudeBase(profile, { angle: Math.PI / 2 }),
			{
				tolerance: 0.01,
			}
		)
		const angles = rotateRingAngles(refined)
		expect(angles.length).toBeGreaterThan(9)
		for (let i = 1; i < angles.length; i++) {
			const turn = angles[i] - angles[i - 1]
			// Trajectory radius of a profile point is |x| (max 2 here).
			expect(2 * (1 - Math.cos(turn / 2))).toBeLessThanOrEqual(0.01 + 1e-12)
		}
	})

	it('sphere mesh-edge sagitta stays within tolerance across levels', async () => {
		for (const tol of [0.05, 0.002636, 0.001]) {
			await withGlobals(
				() => {
					expect(maxSphereSagitta(sphere({ radius: 1 }), 1)).toBeLessThanOrEqual(tol + 1e-12)
				},
				{ tolerance: tol }
			)
		}
	})
})

describe('round-2 regression: minEdgeLength enforced on every sampled run', () => {
	it('rotateExtrude minEdgeLength is governed by the smallest positive |x|', async () => {
		const profile = Contour.from([v2(1, -1), v2(2, -1), v2(2, 1), v2(1, 1)])
		const mesh: any = await withGlobals(() => rotateExtrudeBase(profile, { angle: Math.PI / 2 }), {
			grain: 0.01,
			minEdgeLength: 0.1,
		})
		// Chord cap at radius 1 (x=1): floor((π/2)/(2·asin(0.05))) = 15 facets.
		expect(rotateRingAngles(mesh).length - 1).toBe(15)
		expect(minMeshEdge(mesh)).toBeGreaterThanOrEqual(0.1 - 1e-6)
	})

	it('rotateExtrude segments 0/NaN normalize like omitted segments under controls', async () => {
		const profile = Contour.from([v2(1, -1), v2(2, -1), v2(2, 1), v2(1, 1)])
		for (const seg of [0, Number.NaN]) {
			const mesh: any = await withGlobals(
				() => rotateExtrudeBase(profile, { angle: Math.PI / 2, segments: seg }),
				{ angleTolerance: Math.PI / 32 }
			)
			// Same resolved facet count as omitting segments (16), not the
			// legacy samples-as-segments count (15 facets).
			expect(rotateRingAngles(mesh).length - 1).toBe(16)
		}
	})

	it('ellipsoid minEdgeLength is governed by the smallest axis', async () => {
		await withGlobals(
			() => {
				const m = ellipsoid({ radius: v3(100, 10, 1) })
				expect(m.faces.length).toBe(20)
				expect(minMeshEdge(m)).toBeGreaterThanOrEqual(1 - 1e-9)
				const s = sphere({ radius: v3(100, 10, 1) })
				expect(s.faces.length).toBe(20)
				expect(minMeshEdge(s)).toBeGreaterThanOrEqual(1 - 1e-9)
			},
			{ minEdgeLength: 1 }
		)
		expect(
			resolveSubdivisions({ grainEstimate: 8, radius: 100, minEdgeRadius: 1, minEdgeLength: 1 })
		).toBe(0)
	})

	it('linearExtrude twist minEdgeLength enforces the height step at an axis vertex', async () => {
		const contour = Contour.from([v2(0, 0), v2(10, 0), v2(10, 1)])
		const ringZs = (mesh: any) =>
			[...new Set<number>(mesh.vectors.map((v: any) => Math.round(v.z * 1e6) / 1e6))].sort(
				(a, b) => a - b
			)
		// Height cap floor(0.1/2) = 0, so the structural minimum of 1 step wins
		// instead of the grain estimate's 10 tiny vertical steps at the axis.
		const clamped: any = await withGlobals(
			() => linearExtrudeBase(contour, { height: 0.1, twist: Math.PI }),
			{ grain: 0.01, minEdgeLength: 2 }
		)
		expect(ringZs(clamped).length - 1).toBe(1)

		// Height cap floor(0.2/0.1) = 2 wins over the grain estimate (20) while
		// keeping the vertical axis edges at least minEdgeLength.
		const capped: any = await withGlobals(
			() => linearExtrudeBase(contour, { height: 0.2, twist: Math.PI }),
			{ grain: 0.01, minEdgeLength: 0.1 }
		)
		const zs = ringZs(capped)
		expect(zs.length - 1).toBe(2)
		for (let i = 0; i < zs.length - 1; i++) {
			expect(zs[i + 1] - zs[i]).toBeGreaterThanOrEqual(0.1 - 1e-6)
		}
	})

	it('linearExtrude twist minEdgeLength uses the twist chord relation', async () => {
		const mesh: any = await withGlobals(
			() => linearExtrudeBase(square({ size: 2 }), { height: 0.1, twist: 2 * Math.PI }),
			{ grain: 0.01, minEdgeLength: 2.1 }
		)
		// Rings clustered by z; chord cap at ρ=√2: floor(2π/(2·asin(2.1/(2√2)))) = 3 steps.
		const ringOf = (z: number) => Math.round(z * 1e6) / 1e6
		const zs = [...new Set<number>(mesh.vectors.map((v: any) => ringOf(v.z)))].sort((a, b) => a - b)
		expect(zs.length).toBe(4)
		const step = (2 * Math.PI) / (zs.length - 1)
		for (let i = 0; i < zs.length - 1; i++) {
			const here = mesh.vectors.filter((v: any) => ringOf(v.z) === zs[i])
			const next = mesh.vectors.filter((v: any) => ringOf(v.z) === zs[i + 1])
			for (const v of here) {
				const target = Math.atan2(v.y, v.x) + step
				let best: any
				let bestDiff = Number.POSITIVE_INFINITY
				for (const w of next) {
					let d = Math.atan2(w.y, w.x) - target
					d = Math.atan2(Math.sin(d), Math.cos(d))
					if (Math.abs(d) < bestDiff) {
						bestDiff = Math.abs(d)
						best = w
					}
				}
				expect(bestDiff).toBeLessThan(1e-3)
				const edge = Math.hypot(best.x - v.x, best.y - v.y, best.z - v.z)
				expect(edge).toBeGreaterThanOrEqual(2.1 - 1e-5)
			}
		}
	})

	it('torus with radius <= thickness caps by sampled radial distance (structural wins)', async () => {
		await withGlobals(
			() => {
				// ringSegments = 19 (grain estimate); smallest positive sampled radial
				// distance |1 + 1.5·cos(2πj/19)| ≈ 0.026 (near the cosφ = -2/3 axis
				// crossing) gives a main-segment chord cap of 0, so the structural
				// minimum of 8 main segments wins — whereas the old outer-arc
				// fallback (2π(R+t)) would have allowed the grain estimate of 13.
				const m = torus({ radius: 1, thickness: 1.5 })
				expect(m.vectors.length).toBe(152)
				// With minEdgeLength=1 at radius=thickness=1 the chord cap falls
				// below the structural minimum and construction still succeeds
				// with the structural 8 main segments (faces < default 13×13×2).
				const clamped = torus({ radius: 1, thickness: 1 })
				expect(clamped.faces.length).toBeLessThan(13 * 13 * 2)
			},
			{ minEdgeLength: 0.3 }
		)
		await withGlobals(
			() => {
				expect(torus({ radius: 1, thickness: 1 }).faces.length).toBeLessThan(13 * 13 * 2)
			},
			{ minEdgeLength: 1 }
		)
	})
})

describe('round-2 regression: curve minEdgeLength enforced per chord', () => {
	it('bezier every sampled chord is at least minEdgeLength', async () => {
		await withGlobals(
			() => {
				const pts = outerPts(bezier([v2(0, 0), v2(0, 10), v2(10, 10), v2(10, 0)]))
				expect(minEdgeLength(pts, false)).toBeGreaterThanOrEqual(2 - 1e-9)
			},
			{ minEdgeLength: 2 }
		)
	})

	it('bezier with a stationary endpoint still enforces per-chord minimum', async () => {
		await withGlobals(
			() => {
				const pts = outerPts(bezier([v2(0, 0), v2(0, 0), v2(10, 0), v2(10, 10)]))
				expect(minEdgeLength(pts, false)).toBeGreaterThanOrEqual(2 - 1e-9)
			},
			{ grain: 0.05, minEdgeLength: 2 }
		)
	})
})
