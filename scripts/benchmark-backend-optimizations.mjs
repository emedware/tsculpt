// Backend-optimization comparison harness (evaluate-geometry-backend-optimizations).
//
// Measures, end-to-end including marshaling/call overhead (not microbenchmarks
// of the arithmetic alone):
//   1. VectorMap: current string quantization key vs collision-safe numeric
//      prototypes (nested numeric maps; single-number packing with a string
//      fallback outside its safe range). Equivalence is asserted on a corpus
//      covering duplicates, negatives, half-way points, -0 and out-of-range
//      coordinates before any timing is trusted.
//   2. ts-math WASM: per-call (current API shape) transform/normalize/cross
//      over a whole vertex buffer vs a plain JS loop, plus a JS single-loop
//      "batch proxy" — the compute floor a batched WASM API could reach once
//      per-call crossing/allocation is removed. If a future batched WASM
//      export (`transform_vectors`) exists in the built artifact it is
//      measured directly instead of the proxy.
//   3. Extrusion: real ts-extrude WASM sweep vs a JS fallback sweep of the
//      same square profile (same ring/face construction as
//      src/core/types/extrusion.ts), for the fallback-retention decision.
//
// Usage: node scripts/benchmark-backend-optimizations.mjs [--out path] [--quick]
// Timings are wall-clock/machine-dependent; equivalence results are exact.
// Exit code is non-zero if any equivalence check fails or a present WASM
// backend fails to load. Absent WASM artifacts are recorded, not fatal.

import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { cpus as osCpus } from 'node:os'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const args = process.argv.slice(2)
let quick = false
let outPath = null
for (let i = 0; i < args.length; i++) {
	if (args[i] === '--quick') quick = true
	else if (args[i] === '--out') {
		const v = args[++i]
		if (v === undefined || v.startsWith('--'))
			throw new Error(
				'Usage: benchmark-backend-optimizations.mjs [--out <path>] [--quick] (--out requires a path value)'
			)
		outPath = resolve(process.cwd(), v)
	} else if (args[i].startsWith('--out=')) {
		const v = args[i].slice('--out='.length)
		if (!v) throw new Error('Usage: --out=<path> requires a non-empty path')
		outPath = resolve(process.cwd(), v)
	} else throw new Error(`Unknown argument: ${args[i]} (usage: [--out <path>] [--quick])`)
}

const EPS = 1e-6
const samples = quick ? 3 : 7
const N = quick ? 20_000 : 100_000

function stats(times) {
	const s = [...times].sort((a, b) => a - b)
	const sum = s.reduce((a, b) => a + b, 0)
	return {
		count: s.length,
		minMs: round(s[0]),
		medianMs: round(s[Math.floor(s.length / 2)]),
		meanMs: round(sum / s.length),
		maxMs: round(s[s.length - 1]),
	}
}
const round = (v) => Math.round(v * 1000) / 1000

// Exactly `samples` timed runs, no untimed warm-up hidden before them: the
// first timed run is reported separately as firstRunMs (it carries JIT cost
// for this workload, but the process has already run other workloads, so it
// is NOT a process-cold sample — no cold claim is made) and is also included
// in the stats, so count === samples always.
function bench(fn, runs = samples) {
	const times = []
	let sink = 0
	for (let i = 0; i < runs; i++) {
		const t0 = performance.now()
		sink += fn()
		times.push(performance.now() - t0)
	}
	return { firstRunMs: round(times[0]), ...stats(times), sink }
}

// ---------------------------------------------------------------- VectorMap
const q = (v) => Math.round(v / EPS)

class StringVectorMap {
	constructor() {
		this.m = new Map()
		this.vectors = []
	}
	key(x, y, z) {
		return `${q(x)},${q(y)},${q(z)}`
	}
	index([x, y, z]) {
		const k = this.key(x, y, z)
		let i = this.m.get(k)
		if (i === undefined) {
			i = this.vectors.length
			this.m.set(k, i)
			this.vectors.push([q(x) * EPS, q(y) * EPS, q(z) * EPS])
		}
		return i
	}
}

// Collision-safe wherever the quantized coordinate q = round(c/epsilon) is
// finite: each level is a numeric Map key (SameValueZero: -0 and 0 coincide,
// integers up to 2^53 are exact, larger finite q still key distinctly as
// doubles). Beyond |coord| ≳ 1.8e302, c/epsilon overflows to ±Infinity and
// distinct coordinates collapse onto the Infinity key — the same behaviour
// the retired string key had ("Infinity,..."). Memory: unmeasured (see doc;
// a Float32Array-backed storage probe is a noted follow-up).
class NestedNumericVectorMap {
	constructor() {
		this.root = new Map()
		this.vectors = []
	}
	index([x, y, z]) {
		const qx = q(x)
		const qy = q(y)
		const qz = q(z)
		let m1 = this.root.get(qx)
		if (m1 === undefined) {
			m1 = new Map()
			this.root.set(qx, m1)
		}
		let m2 = m1.get(qy)
		if (m2 === undefined) {
			m2 = new Map()
			m1.set(qy, m2)
		}
		let i = m2.get(qz)
		if (i === undefined) {
			i = this.vectors.length
			m2.set(qz, i)
			this.vectors.push([qx * EPS, qy * EPS, qz * EPS])
		}
		return i
	}
}

// Single-number packing: 18 bits/coordinate (offset binary) fits in 54 bits…
// exceeds the 53-bit safe integer, so 17 bits/coordinate (51 bits) is used:
// |q| <= 65535, i.e. |coord| <= 0.065536 at epsilon=1e-6. Outside that range
// (and for non-finite q) it falls back to the string key in a side map, which
// keeps the prototype correct everywhere but shows how narrow the fast path is.
const PACK_BITS = 17
const PACK_OFF = 1 << (PACK_BITS - 1)
const PACK_MAX = (1 << PACK_BITS) - 1
class PackedNumericVectorMap {
	constructor() {
		this.m = new Map()
		this.slow = new Map()
		this.vectors = []
	}
	index([x, y, z]) {
		const qx = q(x)
		const qy = q(y)
		const qz = q(z)
		const inRange = Math.abs(qx) < PACK_OFF && Math.abs(qy) < PACK_OFF && Math.abs(qz) < PACK_OFF
		const k = inRange
			? (qx + PACK_OFF) * 2 ** (2 * PACK_BITS) + (qy + PACK_OFF) * 2 ** PACK_BITS + (qz + PACK_OFF)
			: `${qx},${qy},${qz}`
		const map = inRange ? this.m : this.slow
		let i = map.get(k)
		if (i === undefined) {
			i = this.vectors.length
			map.set(k, i)
			this.vectors.push([qx * EPS, qy * EPS, qz * EPS])
		}
		return i
	}
}

function vectorMapCorpus() {
	const pts = []
	// Deterministic pseudo-random points (LCG) in a 2000-unit box, with
	// deliberate duplicates and quantized-grid neighbours.
	let seed = 0x12345678
	const rnd = () => {
		seed = (seed * 1664525 + 1013904223) >>> 0
		return (seed / 2 ** 32 - 0.5) * 4000
	}
	for (let i = 0; i < N; i++) {
		const p = [rnd(), rnd(), rnd()]
		pts.push(p)
		if (i % 7 === 0) pts.push([...p]) // exact duplicate
		if (i % 11 === 0) pts.push([p[0] + EPS * 0.4, p[1], p[2]]) // same cell
		if (i % 13 === 0) pts.push([p[0] + EPS * 0.6, p[1], p[2]]) // next cell
	}
	pts.push(
		[0, 0, 0],
		[-0, -0, -0],
		[EPS / 2, -EPS / 2, 0],
		[1e7, -1e7, 123456.789],
		[Number.MAX_SAFE_INTEGER * EPS, 0, 0]
	)
	return pts
}

function runVectorMapPage(Class, pts) {
	const map = new Class()
	const indices = new Array(pts.length)
	for (let i = 0; i < pts.length; i++) indices[i] = map.index(pts[i])
	return { indices, vectors: map.vectors }
}

// Keep the index live through collection, outside the throughput samples.
function measureVectorMapHeap(Class, pts) {
	global.gc()
	const before = process.memoryUsage().heapUsed
	const map = new Class()
	for (const point of pts) map.index(point)
	const start = performance.now()
	global.gc()
	const gcMs = performance.now() - start
	const retainedBytes = process.memoryUsage().heapUsed - before
	return { retainedBytes, bytesPerVector: retainedBytes / map.vectors.length, gcMs }
}

function benchVectorMaps() {
	const pts = vectorMapCorpus()
	const ref = runVectorMapPage(StringVectorMap, pts)
	const results = {}
	const variants = [
		['string (pre-change baseline)', StringVectorMap],
		['nested numeric (adopted)', NestedNumericVectorMap],
		['packed numeric + string fallback', PackedNumericVectorMap],
	]
	for (const [name, Class] of variants) {
		const r = runVectorMapPage(Class, pts)
		const sameIndices = r.indices.every((v, i) => v === ref.indices[i])
		const sameVectors = JSON.stringify(r.vectors) === JSON.stringify(ref.vectors)
		if (!sameIndices || !sameVectors)
			throw new Error(`VectorMap prototype ${name} diverges from string reference`)
		results[name] = bench(() => {
			const m = new Class()
			let s = 0
			for (const p of pts) s += m.index(p)
			return s
		})
	}
	const heap = global.gc
		? Object.fromEntries(variants.map(([name, Class]) => [name, measureVectorMapHeap(Class, pts)]))
		: 'Run node with --expose-gc to measure retained heap and full GC time'
	return {
		heap,
		points: pts.length,
		uniqueVectors: ref.vectors.length,
		equivalent: true,
		timings: results,
	}
}

// ------------------------------------------------------------------ ts-math
// Missing artifact (either file absent) => { status: 'absent' }, recorded
// and non-fatal. A PRESENT artifact that fails to import/instantiate is a
// hard failure: it throws, so the run exits non-zero instead of silently
// reporting 'absent' for a broken backend.
async function loadWasm(jsRel, wasmRel, exportName) {
	const jsPath = resolve(root, jsRel)
	const wasmPath = resolve(root, wasmRel)
	if (!existsSync(jsPath) || !existsSync(wasmPath)) return { status: 'absent' }
	try {
		const mod = await import(jsPath)
		const bytes = readFileSync(wasmPath)
		await mod.default({ module_or_path: bytes })
		return { status: 'present', mod }
	} catch (e) {
		throw new Error(
			`${exportName} WASM artifact is present but failed to load/instantiate: ${e?.message ?? e}`,
			{ cause: e }
		)
	}
}

function makeVertexBuffer(n) {
	const buf = new Float32Array(n * 3)
	let seed = 42
	const rnd = () => {
		seed = (seed * 1664525 + 1013904223) >>> 0
		return (seed / 2 ** 32 - 0.5) * 100
	}
	for (let i = 0; i < buf.length; i++) buf[i] = rnd()
	return buf
}

const MAT = [0.8, -0.6, 0, 5, 0.6, 0.8, 0, -3, 0, 0, 1.2, 7, 0, 0, 0, 1]

const TRANSFORM_TOL = 1e-4 // f32 WASM vs f64 JS; coords ≤ ~200 in magnitude
const NORMALIZE_TOL = 1e-5 // unit components; f32 rounding only

async function benchMath() {
	const out = { availability: 'present', timings: {} }
	const loaded = await loadWasm(
		'public/ts-math-wasm/ts_math.js',
		'public/ts-math-wasm/ts_math_bg.wasm',
		'ts-math'
	)
	if (loaded.status === 'absent') {
		out.availability = 'absent'
		return out
	}
	const mod = loaded.mod
	const verts = makeVertexBuffer(N)
	const transformsJs = (buf) => {
		const [m00, m01, m02, m03, m10, m11, m12, m13, m20, m21, m22, m23] = MAT
		let s = 0
		for (let i = 0; i < buf.length; i += 3) {
			const x = buf[i]
			const y = buf[i + 1]
			const z = buf[i + 2]
			s +=
				m00 * x +
				m01 * y +
				m02 * z +
				m03 +
				m10 * x +
				m11 * y +
				m12 * z +
				m13 +
				m20 * x +
				m21 * y +
				m22 * z +
				m23
		}
		return s
	}
	const transformsWasmPerCall = (buf) => {
		let s = 0
		for (let i = 0; i < buf.length; i += 3) {
			const r = mod.transform_vector(buf[i], buf[i + 1], buf[i + 2], ...MAT)
			s += r[0] + r[1] + r[2]
		}
		return s
	}
	// Equivalence (f32 WASM vs f64 JS): bounded tolerance, reported exactly.
	let maxDiffTransform = 0
	for (let i = 0; i < Math.min(N, 1024) * 3; i += 3) {
		const r = mod.transform_vector(verts[i], verts[i + 1], verts[i + 2], ...MAT)
		const [m00, m01, m02, m03, m10, m11, m12, m13, m20, m21, m22, m23] = MAT
		const js = [
			m00 * verts[i] + m01 * verts[i + 1] + m02 * verts[i + 2] + m03,
			m10 * verts[i] + m11 * verts[i + 1] + m12 * verts[i + 2] + m13,
			m20 * verts[i] + m21 * verts[i + 1] + m22 * verts[i + 2] + m23,
		]
		for (let k = 0; k < 3; k++)
			maxDiffTransform = Math.max(maxDiffTransform, Math.abs(r[k] - js[k]))
	}
	if (maxDiffTransform > TRANSFORM_TOL)
		throw new Error(
			`ts-math transform diverges from JS reference: maxAbsDiff=${maxDiffTransform} > ${TRANSFORM_TOL}`
		)
	// Normalize equivalence over the same sample plus the zero vector
	// (Rust returns [0,0,0] for zero length; the JS loop must agree).
	let maxDiffNormalize = 0
	const normSample = [...verts.slice(0, Math.min(N, 1024) * 3), 0, 0, 0]
	for (let i = 0; i < normSample.length; i += 3) {
		const [x, y, z] = [normSample[i], normSample[i + 1], normSample[i + 2]]
		const r = mod.normalize(x, y, z)
		const len = Math.sqrt(x * x + y * y + z * z)
		const js = len > 0 ? [x / len, y / len, z / len] : [0, 0, 0]
		for (let k = 0; k < 3; k++)
			maxDiffNormalize = Math.max(maxDiffNormalize, Math.abs(r[k] - js[k]))
	}
	if (maxDiffNormalize > NORMALIZE_TOL)
		throw new Error(
			`ts-math normalize diverges from JS reference: maxAbsDiff=${maxDiffNormalize} > ${NORMALIZE_TOL}`
		)
	out.equivalence = {
		transform: { maxAbsDiff: maxDiffTransform, tolerance: TRANSFORM_TOL, passed: true },
		normalize: {
			maxAbsDiff: maxDiffNormalize,
			tolerance: NORMALIZE_TOL,
			passed: true,
			samples: normSample.length / 3,
		},
	}
	const normJs = (buf) => {
		let s = 0
		for (let i = 0; i < buf.length; i += 3) {
			const len = Math.hypot(buf[i], buf[i + 1], buf[i + 2])
			s += len > 0 ? buf[i] / len + buf[i + 1] / len + buf[i + 2] / len : 0
		}
		return s
	}
	const normWasmPerCall = (buf) => {
		let s = 0
		for (let i = 0; i < buf.length; i += 3) {
			const r = mod.normalize(buf[i], buf[i + 1], buf[i + 2])
			s += r[0] + r[1] + r[2]
		}
		return s
	}
	for (const [name, fn] of [
		['transform: JS loop', () => transformsJs(verts)],
		['transform: WASM per-call (current)', () => transformsWasmPerCall(verts)],
		['normalize: JS loop', () => normJs(verts)],
		['normalize: WASM per-call (current)', () => normWasmPerCall(verts)],
	]) {
		const { sink: _sink, ...r } = bench(fn)
		out.timings[name] = r
	}
	if (typeof mod.transform_vectors === 'function') {
		const { sink: _sink, ...r } = bench(() => {
			const res = mod.transform_vectors(verts, new Float32Array(MAT))
			let s = 0
			for (const v of res) s += v
			return s
		})
		out.timings['transform: WASM batched (real export)'] = r
		out.batchedWasm = 'measured (real export)'
	} else {
		out.batchedWasm =
			'not present in built artifact; JS loop above is the batch compute floor (proxy), per-call rows include crossing + Vec allocation'
	}
	return out
}

// --------------------------------------------------------------- extrusion
function meshStats(vertices, faces) {
	// vertices: flat [x,y,z,...] or array of [x,y,z]; faces: flat indices or triplets.
	const v = (i) =>
		Array.isArray(vertices[0])
			? vertices[i]
			: [vertices[i * 3], vertices[i * 3 + 1], vertices[i * 3 + 2]]
	const f = (i) =>
		Array.isArray(faces[0]) ? faces[i] : [faces[i * 3], faces[i * 3 + 1], faces[i * 3 + 2]]
	const bound = {
		minX: Number.POSITIVE_INFINITY,
		minY: Number.POSITIVE_INFINITY,
		minZ: Number.POSITIVE_INFINITY,
		maxX: Number.NEGATIVE_INFINITY,
		maxY: Number.NEGATIVE_INFINITY,
		maxZ: Number.NEGATIVE_INFINITY,
	}
	const nv = Array.isArray(vertices[0]) ? vertices.length : vertices.length / 3
	const nf = Array.isArray(faces[0]) ? faces.length : faces.length / 3
	for (let i = 0; i < nv; i++) {
		const [x, y, z] = v(i)
		bound.minX = Math.min(bound.minX, x)
		bound.maxX = Math.max(bound.maxX, x)
		bound.minY = Math.min(bound.minY, y)
		bound.maxY = Math.max(bound.maxY, y)
		bound.minZ = Math.min(bound.minZ, z)
		bound.maxZ = Math.max(bound.maxZ, z)
	}
	let volume = 0
	for (let i = 0; i < nf; i++) {
		const [a, b, c] = f(i).map((ix) => v(ix))
		volume +=
			(a[0] * (b[1] * c[2] - b[2] * c[1]) -
				a[1] * (b[0] * c[2] - b[2] * c[0]) +
				a[2] * (b[0] * c[1] - b[1] * c[0])) /
			6
	}
	// Raw (unrounded) values: tolerance comparisons must use these, never
	// the 3-decimal report rounding — a bounds tolerance of 1e-6 is
	// meaningless against values already rounded to 1e-3.
	return { vertices: nv, faces: nf, signedVolume: volume, bounds: bound }
}

// Report-only rounding of a meshStats result; never fed back into checks.
function roundedStats(s) {
	const bounds = {}
	for (const k of Object.keys(s.bounds)) bounds[k] = round(s.bounds[k])
	return { vertices: s.vertices, faces: s.faces, signedVolume: round(s.signedVolume), bounds }
}

const EXTRUSION_VOLUME_TOL = 1e-3 // absolute; unit-height prism, f32 WASM coords
const EXTRUSION_BOUNDS_TOL = 1e-6

async function benchExtrusion() {
	const out = { availability: 'present', timings: {} }
	const loaded = await loadWasm(
		'public/ts-extrude-wasm/ts_extrude.js',
		'public/ts-extrude-wasm/ts_extrude_bg.wasm',
		'ts-extrude'
	)
	if (loaded.status === 'absent') {
		out.availability = 'absent'
		return out
	}
	const mod = loaded.mod
	const samplesCount = quick ? 200 : 2000
	const square = [
		[-0.5, -0.5],
		[0.5, -0.5],
		[0.5, 0.5],
		[-0.5, 0.5],
	]
	// Flat inputs for extrude_wasm (same ring layout as ts-extrude.ts).
	const origins = []
	const xs = []
	const ys = []
	const cverts = []
	const ringOffsets = []
	const ringLengths = []
	const sampleRingOffsets = []
	const sampleRingCounts = []
	for (let i = 0; i < samplesCount; i++) {
		const t = i / (samplesCount - 1)
		origins.push(0, 0, t)
		xs.push(1, 0, 0)
		ys.push(0, 1, 0)
		sampleRingOffsets.push(ringOffsets.length)
		ringOffsets.push(cverts.length / 2)
		for (const [x, y] of square) cverts.push(x, y)
		ringLengths.push(4)
		sampleRingCounts.push(1)
	}
	// earcut(square) = [2,3,0, 2,0,1]; start cap is CW (reversed), end CCW.
	const startCapIndices = [2, 0, 3, 2, 1, 0]
	const endCapIndices = [2, 3, 0, 2, 0, 1]
	const extrudeArgs = () => [
		new Float32Array(origins),
		new Float32Array(xs),
		new Float32Array(ys),
		new Float32Array(cverts),
		new Uint32Array(ringOffsets),
		new Uint32Array(ringLengths),
		new Uint32Array(sampleRingOffsets),
		new Uint32Array(sampleRingCounts),
		new Uint32Array(startCapIndices),
		new Uint32Array(endCapIndices),
		true,
	]
	const wasmSweepRaw = () => {
		const r = mod.extrude_wasm(...extrudeArgs())
		try {
			return { vertices: Array.from(r.vertices), faces: Array.from(r.faces) }
		} finally {
			r.free()
		}
	}
	// Timed WASM path reads lengths only (no Array.from copy — that copy is
	// part of the one-off equivalence extraction above, not the sweep).
	const wasmSweep = () => {
		const r = mod.extrude_wasm(...extrudeArgs())
		try {
			return r.vertices.length / 3 + r.faces.length / 3
		} finally {
			r.free()
		}
	}
	// JS fallback geometry for this constant square profile, mirroring
	// src/core/types/extrusion.ts (same quad winding + fan caps) and using
	// the ADOPTED NestedNumericVectorMap, not the retired string key.
	const jsSweepRaw = () => {
		const map = new NestedNumericVectorMap()
		const faces = []
		const rings = []
		for (let i = 0; i < samplesCount; i++) {
			const t = i / (samplesCount - 1)
			rings.push(square.map(([x, y]) => map.index([x, y, t])))
		}
		for (let i = 1; i < samplesCount; i++) {
			const last = rings[i - 1]
			const next = rings[i]
			let vPL = last[3]
			let vNL = next[3]
			for (let j = 0; j < 4; j++) {
				const vPR = last[j]
				const vNR = next[j]
				faces.push([vNL, vPR, vNR], [vPL, vPR, vNL])
				vPL = vPR
				vNL = vNR
			}
		}
		const [first, lastRing] = [rings[0], rings[rings.length - 1]]
		faces.push([first[0], first[2], first[1]], [first[0], first[3], first[2]]) // start cap, outward (-z)
		faces.push([lastRing[0], lastRing[1], lastRing[2]], [lastRing[0], lastRing[2], lastRing[3]]) // end cap, outward (+z)
		return { vertices: map.vectors, faces }
	}
	const jsSweep = () => {
		const g = jsSweepRaw()
		return g.vertices.length + g.faces.length
	}
	// Geometry equivalence vs the real WASM output: counts, signed volume,
	// bounds. Fails the run (throw) outside tolerance.
	const wasmRaw = wasmSweepRaw()
	const wasmStats = meshStats(wasmRaw.vertices, wasmRaw.faces)
	const jsRaw = jsSweepRaw()
	const jsStats = meshStats(jsRaw.vertices, jsRaw.faces)
	const volumeDiff = Math.abs(wasmStats.signedVolume - jsStats.signedVolume)
	const boundsDiff = Math.max(
		...Object.keys(wasmStats.bounds).map((k) => Math.abs(wasmStats.bounds[k] - jsStats.bounds[k]))
	)
	const countsOk = wasmStats.vertices === jsStats.vertices && wasmStats.faces === jsStats.faces
	if (!countsOk || volumeDiff > EXTRUSION_VOLUME_TOL || boundsDiff > EXTRUSION_BOUNDS_TOL)
		throw new Error(
			`extrusion geometry diverges: countsOk=${countsOk} wasm=${JSON.stringify(wasmStats)} js=${JSON.stringify(jsStats)} ` +
				`volumeDiff=${volumeDiff} (tol ${EXTRUSION_VOLUME_TOL}) boundsDiff=${boundsDiff} (tol ${EXTRUSION_BOUNDS_TOL})`
		)
	out.equivalence = {
		// wasm/jsFallback are report-rounded; volumeDiff/boundsDiff above
		// were computed from the unrounded stats and are reported raw.
		wasm: roundedStats(wasmStats),
		jsFallback: roundedStats(jsStats),
		volumeDiff,
		boundsDiff,
		countsEqual: countsOk,
		tolerances: { volume: EXTRUSION_VOLUME_TOL, bounds: EXTRUSION_BOUNDS_TOL },
		passed: true,
	}
	out.results = {
		wasmVertexPlusFaceCount: wasmStats.vertices + wasmStats.faces,
		jsVertexPlusFaceCount: jsStats.vertices + jsStats.faces,
	}
	for (const [name, fn] of [
		['extrusion: WASM (real)', wasmSweep],
		['extrusion: JS fallback equivalent', jsSweep],
	]) {
		const { sink: _sink, ...r } = bench(fn)
		out.timings[name] = r
	}
	return out
}

// --------------------------------------------------------------------- main
const report = {
	schemaVersion: 1,
	change: 'evaluate-geometry-backend-optimizations',
	generatedAt: new Date().toISOString(),
	environment: {
		node: process.version,
		platform: process.platform,
		arch: process.arch,
		cpus: osCpus().length,
	},
	workload: {
		points: N,
		timedRunsPerBenchmark: samples,
		quick,
		note: 'first timed run is firstRunMs, included in stats; no process-cold claim',
	},
	vectorMap: benchVectorMaps(),
	tsMath: await benchMath(),
	extrusion: await benchExtrusion(),
}
const json = `${JSON.stringify(report, null, 2)}\n`
if (outPath) writeFileSync(outPath, json)
process.stdout.write(json)
console.error(
	`[benchmark-backend-optimizations] vectorMap equivalent=${report.vectorMap.equivalent} tsMath=${report.tsMath.availability} extrusion=${report.extrusion.availability}`
)
