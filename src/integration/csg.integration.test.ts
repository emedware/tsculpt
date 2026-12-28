import { describe, expect, it, vi } from 'vitest'
import hangerHub from '../../example/coat-rack.sculpt'
import jscad from '../algorithms/jscad'
import tsCsg from '../algorithms/ts-csg'
import { box, cylinder } from '../core/geometries'
import type { AMesh } from '../core/types'
import { v3 } from '../core/types/builders'
import { AMesh as AMeshClass, Mesh } from '../core/types/mesh'
import {
	coatRackBlindStops,
	coatRackFlatZ,
	generalSubtractStats,
	referenceCoatRackHub,
} from './coat-rack-reference'
import { bounds, signedVolume } from './helpers'

// Analytic fixtures: two unit boxes (half-extent 1) offset by 1 along X.
// A=[-1,1]³, B=[0,2]×[-1,1]². Union x∈[-1,2] (vol 12), intersect x∈[0,1]
// (vol 4), A−B x∈[-1,0] (vol 4). Extents are exact regardless of backend
// triangulation, so they are asserted strictly.
//
// The coplanar-boolean defects formerly tracked by `fix-csg-intersection`
// are fixed in the native backend: union/intersect/subtract on these
// fixtures now return the analytic volumes (12/4/4), asserted strictly
// below. The hull defect tracked by `fix-convex-hull` is fixed as well:
// the complete incremental hull asserts the analytic volume 12, closed
// topology, and containment below.
const a = () => box({ radius: 1 })
const b = () => box({ radius: 1, center: v3(1, 0, 0) })

/** Closed topology: every directed edge occurs exactly once, with its
 * opposite directed edge also present exactly once. */
function expectClosedHull(mesh: AMesh) {
	const directed = new Map<string, number>()
	for (const f of mesh.faces) {
		for (let i = 0; i < 3; i++) {
			const key = `${f[i]}>${f[(i + 1) % 3]}`
			directed.set(key, (directed.get(key) ?? 0) + 1)
		}
	}
	expect(directed.size).toBeGreaterThan(0)
	for (const [key, count] of directed) {
		const [a, b] = key.split('>').map(Number)
		expect(count, `directed edge ${key}`).toBe(1)
		expect(directed.get(`${b}>${a}`), `opposite of ${key}`).toBe(1)
	}
}

/** Every source vertex lies inside or on every hull face plane. */
function expectHullContains(hull: AMesh, sources: AMesh[]) {
	const hb = bounds(hull)
	const tol = 1e-4 * Math.max(hb.maxX - hb.minX, hb.maxY - hb.minY, hb.maxZ - hb.minZ)
	for (const f of hull.faces) {
		const [a, b, c] = [f[0], f[1], f[2]].map((i) => hull.vectors[i])
		const ab = [b.x - a.x, b.y - a.y, b.z - a.z]
		const ac = [c.x - a.x, c.y - a.y, c.z - a.z]
		const n = [
			ab[1] * ac[2] - ab[2] * ac[1],
			ab[2] * ac[0] - ab[0] * ac[2],
			ab[0] * ac[1] - ab[1] * ac[0],
		]
		const len = Math.hypot(...n)
		expect(len).toBeGreaterThan(0)
		const u = n.map((v) => v / len)
		for (const src of sources) {
			for (const p of src.vectors) {
				const d = u[0] * (p.x - a.x) + u[1] * (p.y - a.y) + u[2] * (p.z - a.z)
				expect(d, `source vertex outside hull face ${f}`).toBeLessThanOrEqual(tol)
			}
		}
	}
}

function expectBoxExtents(mesh: AMesh, x: [number, number]) {
	const bnd = bounds(mesh)
	expect(bnd.minX).toBeCloseTo(x[0], 3)
	expect(bnd.maxX).toBeCloseTo(x[1], 3)
	expect(bnd.minY).toBeCloseTo(-1, 3)
	expect(bnd.maxY).toBeCloseTo(1, 3)
	expect(bnd.minZ).toBeCloseTo(-1, 3)
	expect(bnd.maxZ).toBeCloseTo(1, 3)
	expect(mesh.faces.length).toBeGreaterThan(0)
	expect(mesh.vectors.length).toBeGreaterThan(0)
}

/** Socket frame from the coat-rack example: local (x, y, h) to world. */
function socketPoint(
	azimuth: number,
	tilt: number,
	down: boolean,
	r: number,
	z: number,
	x: number,
	y: number,
	h: number
) {
	const c = Math.cos(tilt)
	const s = Math.sin(tilt)
	const u = Math.cos(azimuth)
	const v = Math.sin(azimuth)
	const radial = r + x * c + h * s
	return {
		x: radial * u - y * v,
		y: radial * v + y * u,
		z: (down ? -1 : 1) * (z - x * s + h * c),
	}
}

interface SocketFrame {
	azimuth: number
	tilt: number
	down: boolean
	r: number
	z: number
}

/** All seven socket frames (top, upper x3, lower x3) for the hub parameters. */
function hubSocketFrames(depth: number, footDegrees: number) {
	const footTilt = (footDegrees * Math.PI) / 180
	const footReach = 13 + 580 * Math.sin(footTilt)
	const hangerTilt = Math.asin((footReach / 2 - 9 - 22) / (580 + depth))
	const topR = 22 + depth * Math.sin(hangerTilt)
	const topZ = 7 + depth * Math.cos(hangerTilt)
	const bottomR = 13 + depth * Math.sin(footTilt)
	const bottomZ = 7 + depth * Math.cos(footTilt)
	const peak = topZ + (topR - 13) * Math.tan(hangerTilt)
	const step = Math.PI / 6
	const frames: SocketFrame[] = [{ azimuth: 0, tilt: 0, down: false, r: 0, z: peak }]
	for (let i = 0; i < 3; i++)
		frames.push({ azimuth: (4 * i + 2) * step, tilt: hangerTilt, down: false, r: topR, z: topZ })
	for (let i = 0; i < 3; i++)
		frames.push({ azimuth: 4 * i * step, tilt: footTilt, down: true, r: bottomR, z: bottomZ })
	return { frames, footTilt, bottomR, bottomZ }
}

function minVertexDistance(mesh: AMesh, p: { x: number; y: number; z: number }) {
	let best = Number.POSITIVE_INFINITY
	for (const v of mesh.vectors) best = Math.min(best, Math.hypot(v.x - p.x, v.y - p.y, v.z - p.z))
	return best
}

describe('real ts-csg WASM booleans (fake op3.tester must not serve)', () => {
	it('union3 produces the analytic union extents via the WASM backend', async () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
		try {
			const result = await tsCsg.union3!(a(), b())
			// Backend identity: real WASM result, not the fake tester mesh and
			// not a silent JSCAD fallback.
			expect(result.constructor.name).toBe('CsgResultMesh')
			expect(warn.mock.calls.flat().join(' ')).not.toContain('falling back to JSCAD')
			expectBoxExtents(result, [-1, 2])
			// Analytic volume 12 (regression-fixed; see header).
			expect(Math.abs(signedVolume(result))).toBeCloseTo(12, 3)
		} finally {
			warn.mockRestore()
		}
	})

	it('intersect3 produces the analytic intersection extents', async () => {
		const result = await tsCsg.intersect3!(a(), b())
		expect(result.constructor.name).toBe('CsgResultMesh')
		expectBoxExtents(result, [0, 1])
		// Analytic volume 4 (coplanar faces formerly lost — regression got 1.33).
		expect(Math.abs(signedVolume(result))).toBeCloseTo(4, 3)
	})

	it('subtract3 produces the analytic half-slab via the WASM backend', async () => {
		const result = await tsCsg.subtract3!(a(), b())
		expect(result.constructor.name).toBe('CsgResultMesh')
		// Analytic difference is the x∈[-1,0] slab, volume 4. Formerly the
		// backend spanned [-1,1] with vol ≈6.67 (removed block retained);
		// the native regression is bsp.rs
		// `subtract_x_offset_cube_leaves_half_slab`.
		expectBoxExtents(result, [-1, 0])
		expect(Math.abs(signedVolume(result))).toBeCloseTo(4, 3)
	})

	it('hull3 of a single cube is the cube itself (WASM)', async () => {
		const src = a()
		const result = await tsCsg.hull3!(src)
		expect(result.constructor.name).toBe('CsgResultMesh')
		expectBoxExtents(result, [-1, 1])
		// Analytic cube volume 8, outward winding (positive signed volume).
		expect(signedVolume(result)).toBeCloseTo(8, 2)
		expectClosedHull(result)
		expectHullContains(result, [src])
	})

	it('hull3 spans both boxes with the analytic convex volume', async () => {
		const srcA = a()
		const srcB = b()
		const result = await tsCsg.hull3!(srcA, srcB)
		expect(result.constructor.name).toBe('CsgResultMesh')
		expectBoxExtents(result, [-1, 2])
		// The convex hull of A∪B is the box [-1,2]×[-1,1]², volume 12.
		expect(signedVolume(result)).toBeCloseTo(12, 2)
		expectClosedHull(result)
		expectHullContains(result, [srcA, srcB])
	})

	it('hull3 of transformed cylinders encloses sources and matches JSCAD bounds/volume', async () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
		const log = vi.spyOn(console, 'log').mockImplementation(() => {})
		try {
			const cylA = cylinder({ radius: 2, height: 6, segments: 24 }).translate(v3(-4, 0, 0))
			const cylB = cylinder({ radius: 1.5, height: 5, segments: 24 })
				.rotateZ(Math.PI / 3)
				.translate(v3(4, 1, 0.5))
			const inputVertices = cylA.vectors.length + cylB.vectors.length

			const started = performance.now()
			const result = await tsCsg.hull3!(cylA, cylB)
			const elapsedMs = performance.now() - started
			// Record representative size/runtime to catch pathological behavior
			// (task 3.2); the assertion guards against runaway blowups only.
			console.info(
				`[fix-convex-hull] cylinder hull: ${inputVertices} source vertices, ${result.faces.length} faces, ${elapsedMs.toFixed(1)}ms`
			)
			expect(elapsedMs).toBeLessThan(5000)
			expect(result.constructor.name).toBe('CsgResultMesh')
			expect(warn.mock.calls.flat().join(' ')).not.toContain('falling back to JSCAD')
			expect(signedVolume(result)).toBeGreaterThan(0)
			expectClosedHull(result)
			expectHullContains(result, [cylA, cylB])

			// JSCAD comparison (bounds + volume only; triangulation may differ).
			const jscadResult = await jscad.hull3!(cylA, cylB)
			const wb = bounds(result)
			const jb = bounds(jscadResult)
			for (const key of ['minX', 'maxX', 'minY', 'maxY', 'minZ', 'maxZ'] as const) {
				expect(wb[key], `bounds ${key} vs JSCAD`).toBeCloseTo(jb[key], 2)
			}
			expect(signedVolume(result)).toBeCloseTo(Math.abs(signedVolume(jscadResult)), 1)
		} finally {
			warn.mockRestore()
			log.mockRestore()
		}
	})

	// fix-solid-cut-closure / construct-coat-rack-sole-directly: the frozen
	// reference hub (coat-rack-reference.ts) is still built pointed and
	// flattened by subtracting one oversized box whose top face is the sole
	// plane. That original ts-csg regression must keep running a real
	// subtraction: closed (no open edges), on/above the cut plane, sockets
	// intact, at defaults and parameter extremes.
	it.each([
		['default', {}],
		['min angle/depth', { 'Foot angle from vertical': 25, 'Socket depth': 20 }],
		['max angle/depth', { 'Foot angle from vertical': 35, 'Socket depth': 30 }],
	])('hub box truncation (reference ts-csg) is closed (%s)', async (_label, params) => {
		const depth = (params as Record<string, number>)['Socket depth'] ?? 25
		const footDegrees = (params as Record<string, number>)['Foot angle from vertical'] ?? 32
		const tilt = (footDegrees * Math.PI) / 180
		const flatZ = 7 + depth * Math.cos(tilt) + 13 * Math.sin(tilt)
		const generalBefore = generalSubtractStats.calls
		const produced = referenceCoatRackHub(params as Record<string, number>)
		const mesh = (await produced) as unknown as AMesh
		// Real subtraction, not a fallback: the WASM backend owns the result,
		// and the raw general kernel (not any accelerated dispatch) ran.
		expect(generalSubtractStats.calls, 'general subtract invocations').toBe(generalBefore + 1)
		expect(mesh.constructor.name).toBe('CsgResultMesh')
		expectClosedHull(mesh)
		expect(signedVolume(mesh)).toBeGreaterThan(0)
		const bnd = bounds(mesh)
		// Sole plane: nothing below it, and the cut faces lie exactly on it.
		expect(bnd.minZ).toBeCloseTo(-flatZ, 3)
		// Socket mouths (rim ring) and blind stops (floor centres) preserved:
		// every socket frame must still have its rim vertices and stop centre.
		const { frames } = hubSocketFrames(depth, footDegrees)
		for (const f of frames) {
			const stop = socketPoint(f.azimuth, f.tilt, f.down, f.r, f.z, 0, 0, -depth)
			expect(minVertexDistance(mesh, stop), `blind stop ${JSON.stringify(stop)}`).toBeLessThan(0.02)
			for (const [x, y] of [
				[11, 0],
				[0, 11],
			] as const) {
				const rim = socketPoint(f.azimuth, f.tilt, f.down, f.r, f.z, x, y, 0)
				expect(minVertexDistance(mesh, rim), `mouth rim ${JSON.stringify(rim)}`).toBeLessThan(0.02)
			}
		}
		// Cap footprint: the sole triangle from the manual construction —
		// ridge points where the apex-to-rim edges cross the sole plane.
		// Cap faces must lie inside it (socket openings the plane crosses
		// remove some area), cover most of it, and include its corners.
		const { bottomR, bottomZ } = hubSocketFrames(depth, footDegrees)
		const step = Math.PI / 6
		const apexZ = -bottomZ - bottomR * Math.tan(tilt)
		const ridge = [0, 1, 2].map((i) => {
			const rimIdx = (4 * i + 2) % 12
			const yv = 44 * Math.cos((((rimIdx + 2) % 4) - 2) * step)
			const rim = {
				x: 44 * Math.cos(rimIdx * step),
				y: 44 * Math.sin(rimIdx * step),
				z: -bottomZ - (bottomR - yv) * Math.tan(tilt),
			}
			const t = (-flatZ - apexZ) / (rim.z - apexZ)
			return { x: rim.x * t, y: rim.y * t, z: -flatZ }
		})
		for (const rp of ridge)
			expect(minVertexDistance(mesh, rp), `sole corner ${JSON.stringify(rp)}`).toBeLessThan(0.05)
		const triArea =
			Math.abs(
				(ridge[1].x - ridge[0].x) * (ridge[2].y - ridge[0].y) -
					(ridge[2].x - ridge[0].x) * (ridge[1].y - ridge[0].y)
			) / 2
		let capArea = 0
		for (const f of mesh.faces) {
			const [a, b, c] = f.map((i) => mesh.vectors[i])
			if (
				Math.abs(a.z + flatZ) < 1e-3 &&
				Math.abs(b.z + flatZ) < 1e-3 &&
				Math.abs(c.z + flatZ) < 1e-3
			) {
				const ab = [b.x - a.x, b.y - a.y]
				const ac = [c.x - a.x, c.y - a.y]
				capArea += Math.abs(ab[0] * ac[1] - ab[1] * ac[0]) / 2
				// Every cap vertex lies inside the sole triangle.
				for (const p of [a, b, c]) {
					const [r0, r1, r2] = ridge
					const denom = (r1.y - r2.y) * (r0.x - r2.x) + (r2.x - r1.x) * (r0.y - r2.y)
					const w0 = ((r1.y - r2.y) * (p.x - r2.x) + (r2.x - r1.x) * (p.y - r2.y)) / denom
					const w1 = ((r2.y - r0.y) * (p.x - r2.x) + (r0.x - r2.x) * (p.y - r2.y)) / denom
					const w2 = 1 - w0 - w1
					expect(Math.min(w0, w1, w2)).toBeGreaterThanOrEqual(-1e-3)
				}
			}
		}
		// Socket cavities crossing the plane remove part of the triangle,
		// but the cap must cover most of the sole footprint. The 0.1% slack
		// absorbs float32 summation noise across differing triangulations
		// (merged vs fragmented caps sum to the same area within ~1e-7).
		expect(capArea).toBeLessThan(triArea * 1.001)
		expect(capArea).toBeGreaterThan(triArea * 0.5)
		// Footprint preserved: the hub's 44 mm outer radius survives the cut.
		expect(Math.max(Math.abs(bnd.minX), Math.abs(bnd.maxX))).toBeCloseTo(44, 3)
	})

	// construct-coat-rack-sole-directly: the printable hub builds its sole
	// directly (shared ridge outline + cap, no Boolean) and must match the
	// frozen ts-csg reference above — closed topology, sole plane, sockets,
	// bounds, and volume within the documented tolerances below.
	it.each([
		['default', {}],
		['min angle/depth', { 'Foot angle from vertical': 25, 'Socket depth': 20 }],
		['max angle/depth', { 'Foot angle from vertical': 35, 'Socket depth': 30 }],
	])('direct hub matches reference sole construction (%s)', async (_label, params) => {
		const depth = (params as Record<string, number>)['Socket depth'] ?? 25
		const footDegrees = (params as Record<string, number>)['Foot angle from vertical'] ?? 32
		const flatZ = coatRackFlatZ({ 'Socket depth': depth, 'Foot angle from vertical': footDegrees })

		const spies = (['subtract', 'union', 'intersect'] as const).map((op) =>
			vi.spyOn(AMeshClass.prototype, op)
		)
		let direct: AMesh
		let booleanCalls: number[] = []
		try {
			const produced = hangerHub(params as Parameters<typeof hangerHub>[0])
			direct = (await (produced as unknown as { compute(): Promise<AMesh> }).compute()) as AMesh
			// Capture counts BEFORE restore: mockRestore() clears mock.calls,
			// so asserting on the spies afterwards would be vacuous.
			booleanCalls = spies.map((spy) => spy.mock.calls.length)
			for (const count of booleanCalls) expect(count).toBe(0)
		} finally {
			for (const spy of spies) spy.mockRestore()
		}
		// Zero Boolean calls (captured above), and no WASM backend owned it.
		expect(booleanCalls).toEqual([0, 0, 0])
		expect(direct.constructor.name).not.toBe('CsgResultMesh')
		expectClosedHull(direct)
		const directVolume = signedVolume(direct)
		expect(directVolume).toBeGreaterThan(0)
		const db = bounds(direct)
		expect(db.minZ).toBeCloseTo(-flatZ, 3)

		const generalBefore = generalSubtractStats.calls
		const reference = (await referenceCoatRackHub(
			params as Record<string, number>
		)) as unknown as AMesh
		// The reference baseline ran the raw general kernel exactly once.
		expect(generalSubtractStats.calls).toBe(generalBefore + 1)
		expect(reference.constructor.name).toBe('CsgResultMesh')
		expectClosedHull(reference)
		const referenceVolume = signedVolume(reference)
		const rb = bounds(reference)
		// Documented tolerances: bounds within 0.05 mm, volume within 0.1%
		// (observed agreement is far tighter — identical to 2 d.p. at all
		// three parameter states; see press/docs/benchmarks.md).
		for (const key of ['minX', 'maxX', 'minY', 'maxY', 'minZ', 'maxZ'] as const) {
			expect(Math.abs(db[key] - rb[key]), `bounds ${key}`).toBeLessThan(0.05)
		}
		const relError = Math.abs(directVolume - referenceVolume) / referenceVolume
		console.info(
			`[construct-coat-rack-sole-directly] ${_label}: direct=${directVolume.toFixed(2)} reference=${referenceVolume.toFixed(2)} relError=${(relError * 100).toFixed(3)}% flatZ=${flatZ.toFixed(3)}`
		)
		expect(relError).toBeLessThan(0.001)

		// Socket sections preserved exactly as in the reference regression:
		// every blind stop and mouth rim vertex present in the direct mesh.
		const { frames } = hubSocketFrames(depth, footDegrees)
		// The shared helper used by the benchmark gate agrees with these frames.
		const helperStops = coatRackBlindStops({
			'Socket depth': depth,
			'Foot angle from vertical': footDegrees,
		} as Record<string, number>)
		for (const f of frames) {
			const stop = socketPoint(f.azimuth, f.tilt, f.down, f.r, f.z, 0, 0, -depth)
			expect(
				helperStops.some((p) => Math.hypot(p.x - stop.x, p.y - stop.y, p.z - stop.z) < 1e-9),
				`helper blind stop ${JSON.stringify(stop)}`
			).toBe(true)
		}
		for (const f of frames) {
			const stop = socketPoint(f.azimuth, f.tilt, f.down, f.r, f.z, 0, 0, -depth)
			expect(minVertexDistance(direct, stop), `blind stop ${JSON.stringify(stop)}`).toBeLessThan(
				0.02
			)
			for (const [x, y] of [
				[11, 0],
				[0, 11],
			] as const) {
				const rim = socketPoint(f.azimuth, f.tilt, f.down, f.r, f.z, x, y, 0)
				expect(minVertexDistance(direct, rim), `mouth rim ${JSON.stringify(rim)}`).toBeLessThan(
					0.02
				)
			}
		}
	})

	// fix-boolean-closure-regressions: intersecting the (already socketed)
	// hub with a keep-box that clips only its underside tip — bottom plane
	// 1 mm above the sole plane — must return a closed mesh whose cut face
	// lies on the box plane and whose sockets survive. The BSP/clip
	// intersection formerly left hundreds of boundary edges along the
	// faceted socket curves where the independently clipped cap disagreed
	// with the retained surface; the single-crossing-plane intersection
	// now derives the cap from the retained surface's own boundary.
	// fix-boolean-closure-regressions (real WASM four-cylinder fixture,
	// mirroring the native bsp.rs regression): a plate cut by the union of
	// four separated through-cylinders must be closed and deterministic
	// across cutter component orders, with the analytic volume.
	it('plate minus four-cylinder disconnected cutter is closed and order-deterministic (WASM)', async () => {
		const plate = () => box([v3(-40, -30, -1.5), v3(40, 30, 1.5)])
		const centers = [
			[-30, -20],
			[30, -20],
			[-30, 20],
			[30, 20],
		] as const
		const holeAt = (x: number, y: number) =>
			cylinder({ radius: 2, height: 3.2, segments: 26, center: v3(x, y, 0) })
		const build = async (order: readonly number[]): Promise<AMesh> => {
			const [fx, fy] = centers[order[0]]
			let cutter: AMesh = holeAt(fx, fy)
			for (const i of order.slice(1)) {
				const [x, y] = centers[i]
				cutter = await tsCsg.union3!(cutter, holeAt(x, y))
			}
			return tsCsg.subtract3!(plate(), cutter)
		}
		const canonical = (mesh: AMesh) => {
			const used = new Set<number>()
			for (const f of mesh.faces) for (const vi of f) used.add(vi)
			return [...used]
				.map((vi) => mesh.vectors[vi])
				.map((v) => `${Math.round(v.x * 1000)},${Math.round(v.y * 1000)},${Math.round(v.z * 1000)}`)
				.sort()
		}
		const polyArea = 0.5 * 26 * 2 * 2 * Math.sin((2 * Math.PI) / 26)
		const expectedVol = 80 * 60 * 3 - 4 * polyArea * 3

		// Raw concatenation cutter (no intermediate unions): component
		// order is purely the concatenation order, mirroring the native
		// determinism fixture.
		const concatCutter = (order: readonly number[]): AMesh => {
			const parts = order.map((i) => {
				const [x, y] = centers[i]
				return holeAt(x, y)
			})
			const vectors = parts.flatMap((p) => p.vectors)
			const faces: [number, number, number][] = []
			let off = 0
			for (const p of parts) {
				for (const f of p.faces) faces.push([f[0] + off, f[1] + off, f[2] + off])
				off += p.vectors.length
			}
			return new Mesh(faces, vectors)
		}
		const fwd = await build([0, 1, 2, 3])
		const fwd2 = await build([0, 1, 2, 3])
		const rev = await build([3, 2, 1, 0])
		const fwdCat = await tsCsg.subtract3!(plate(), concatCutter([0, 1, 2, 3]))
		const revCat = await tsCsg.subtract3!(plate(), concatCutter([3, 2, 1, 0]))

		for (const mesh of [fwd, fwd2, rev, fwdCat, revCat]) {
			expect(mesh.constructor.name).toBe('CsgResultMesh')
			expectClosedHull(mesh)
			expect(Math.abs(signedVolume(mesh) - expectedVol)).toBeLessThan(1)
			// Bores clear: no vertex inside any hole well within the rim
			// (rim chord midpoints sit at r≈1.985; wall vertices at r=2).
			for (const v of mesh.vectors) {
				for (const [cx, cy] of centers) {
					const d = Math.hypot(v.x - cx, v.y - cy)
					if (Math.abs(v.z) <= 1.5) expect(d).toBeGreaterThanOrEqual(1.8)
				}
			}
		}
		// Determinism: identical construction is byte-stable. Reversed
		// union order is closed with the same analytic volume (above);
		// reversed raw concatenation order yields exactly the same
		// canonical vertex geometry (mirrors the native fixture, where
		// intermediate union preprocessing legitimately differs).
		expect(canonical(fwd2)).toEqual(canonical(fwd))
		expect(canonical(revCat)).toEqual(canonical(fwdCat))
	})

	it('hub intersected with box clipping only the underside tip is closed', async () => {
		const depth = 25
		const footDegrees = 32
		const tilt = (footDegrees * Math.PI) / 180
		const flatZ = 7 + depth * Math.cos(tilt) + 13 * Math.sin(tilt)
		const cutZ = -flatZ + 1
		const produced = hangerHub({})
		const mesh = (await (produced as unknown as { compute(): Promise<AMesh> }).compute()) as AMesh
		const keep = box([v3(-100, -100, cutZ), v3(100, 100, 100)])
		const result = await tsCsg.intersect3!(mesh, keep)
		expect(result.constructor.name).toBe('CsgResultMesh')
		expectClosedHull(result)
		expect(signedVolume(result)).toBeGreaterThan(0)
		const bnd = bounds(result)
		// Nothing below the keep-box bottom plane; the cut face lies on it.
		expect(bnd.minZ).toBeCloseTo(cutZ, 3)
		let capArea = 0
		for (const f of result.faces) {
			const [a, b, c] = f.map((i) => result.vectors[i])
			if (
				Math.abs(a.z - cutZ) < 1e-3 &&
				Math.abs(b.z - cutZ) < 1e-3 &&
				Math.abs(c.z - cutZ) < 1e-3
			) {
				const ab = [b.x - a.x, b.y - a.y]
				const ac = [c.x - a.x, c.y - a.y]
				capArea += Math.abs(ab[0] * ac[1] - ab[1] * ac[0]) / 2
			}
		}
		expect(capArea).toBeGreaterThan(0)
		// Sockets preserved: every blind stop, and every rim point the tip
		// clip does not reach, is still present as a mesh vertex.
		const { frames } = hubSocketFrames(depth, footDegrees)
		for (const f of frames) {
			const stop = socketPoint(f.azimuth, f.tilt, f.down, f.r, f.z, 0, 0, -depth)
			expect(minVertexDistance(result, stop), `blind stop ${JSON.stringify(stop)}`).toBeLessThan(
				0.02
			)
			for (const [x, y] of [
				[11, 0],
				[-11, 0],
				[0, 11],
				[0, -11],
			] as const) {
				const rim = socketPoint(f.azimuth, f.tilt, f.down, f.r, f.z, x, y, 0)
				if (rim.z <= cutZ) continue // legitimately clipped by the tip cut
				expect(minVertexDistance(result, rim), `mouth rim ${JSON.stringify(rim)}`).toBeLessThan(
					0.02
				)
			}
		}
		// Footprint preserved above the cut.
		expect(Math.max(Math.abs(bnd.minX), Math.abs(bnd.maxX))).toBeCloseTo(44, 3)
	})

	it('hub with showRods preview transform is closed', async () => {
		const produced = hangerHub({ 'Show rods': true } as Parameters<typeof hangerHub>[0])
		const mesh = (await (produced as unknown as { compute(): Promise<AMesh> }).compute()) as AMesh
		expectClosedHull(mesh)
		const volume = signedVolume(mesh)
		expect(volume).toBeGreaterThan(0)
		// Rods keep their full extent: lower rod ends reach far below the
		// hub (the pre-fix subtraction truncated them to ~8 mm stubs,
		// leaving minY at -35 instead of about -504).
		const bnd = bounds(mesh)
		expect(bnd.minY).toBeLessThan(-480)
		expect(volume).toBeGreaterThan(1_250_000)
		const { frames } = hubSocketFrames(25, 32)
		const rotZ = Math.PI / 10
		for (const f of frames) {
			const end = socketPoint(f.azimuth, f.tilt, f.down, f.r, f.z, 0, 0, 580 - 25)
			const x1 = end.x * Math.cos(rotZ) - end.y * Math.sin(rotZ)
			const y1 = end.x * Math.sin(rotZ) + end.y * Math.cos(rotZ)
			// rotateX(-PI/2): (x, y, z) -> (x, z, -y)
			const transformed = { x: x1, y: end.z, z: -y1 }
			expect(
				minVertexDistance(mesh, transformed),
				`rod end ${JSON.stringify(transformed)}`
			).toBeLessThan(0.1)
		}
	})

	it('hull3 leaves the envelope unchanged when a mesh is contained', async () => {
		const outer = a()
		const inner = box({ radius: 0.25, center: v3(0.25, -0.25, 0.25) })
		const plain = await tsCsg.hull3!(outer)
		const withInner = await tsCsg.hull3!(outer, inner)
		expect(withInner.constructor.name).toBe('CsgResultMesh')
		expectBoxExtents(withInner, [-1, 1])
		expect(Math.abs(signedVolume(withInner))).toBeCloseTo(Math.abs(signedVolume(plain)), 3)
		const ob = bounds(withInner)
		const pb = bounds(plain)
		for (const key of ['minX', 'maxX', 'minY', 'maxY', 'minZ', 'maxZ'] as const) {
			expect(ob[key], `contained hull bounds ${key}`).toBeCloseTo(pb[key], 3)
		}
	})
})
