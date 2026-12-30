import earcut from 'earcut'
import { describe, expect, it } from 'vitest'
import { withDiagnostics } from '../core/diagnostics'
import { box } from '../core/geometries'
import { frameBase } from '../core/local-coordinate-frames'
import { resolveComputable } from '../core/ts/async'
import { v3 } from '../core/types/builders'
import { type AMesh, MeshBase } from '../core/types/mesh'
import { analyzePrintFeatures } from '../manufacturing'
import { parameterizedExports } from '../meta'

type P2 = [number, number]

function extrudePolygon(points: P2[], z0: number, z1: number): MeshBase {
	const indices = earcut(points.flat())
	const vectors = [...points.map(([x, y]) => v3(x, y, z0)), ...points.map(([x, y]) => v3(x, y, z1))]
	const faces: [number, number, number][] = []
	const n = points.length
	for (let i = 0; i < indices.length; i += 3) {
		const a = indices[i]!
		const b = indices[i + 1]!
		const c = indices[i + 2]!
		faces.push([n + a, n + b, n + c], [a, c, b])
	}
	for (let i = 0; i < n; i++) {
		const j = (i + 1) % n
		faces.push([i, j, n + j], [i, n + j, n + i])
	}
	return new MeshBase({ faces, vectors })
}

function mergeMeshes(...meshes: AMesh[]): MeshBase {
	const vectors: ReturnType<typeof v3>[] = []
	const faces: [number, number, number][] = []
	for (const mesh of meshes) {
		const offset = vectors.length
		for (const vector of mesh.vectors) vectors.push(v3(vector[0], vector[1], vector[2]))
		for (const face of mesh.faces)
			faces.push([face[0] + offset, face[1] + offset, face[2] + offset])
	}
	return new MeshBase({ faces, vectors })
}

/** Plate with a centered 5x5 pocket of the given depth. */
function recessedPlate(depth: number, cx: number): MeshBase {
	const outer: P2[] = [
		[cx - 5, -5],
		[cx + 5, -5],
		[cx + 5, 5],
		[cx - 5, 5],
	]
	const inner: P2[] = [
		[cx - 1.5, -1.5],
		[cx + 1.5, -1.5],
		[cx + 1.5, 1.5],
		[cx - 1.5, 1.5],
	]
	const zTop = 12
	const zFloor = zTop - depth
	const vectors: ReturnType<typeof v3>[] = []
	const index = (x: number, y: number, z: number) => {
		vectors.push(v3(x, y, z))
		return vectors.length - 1
	}
	const oBottom = outer.map(([x, y]) => index(x, y, 9.5))
	const oTop = outer.map(([x, y]) => index(x, y, zTop))
	const iFloor = inner.map(([x, y]) => index(x, y, zFloor))
	const iTop = inner.map(([x, y]) => index(x, y, zTop))
	const faces: [number, number, number][] = []
	faces.push([oBottom[0]!, oBottom[2]!, oBottom[1]!], [oBottom[0]!, oBottom[3]!, oBottom[2]!])
	for (let i = 0; i < 4; i++) {
		const j = (i + 1) % 4
		faces.push([oBottom[i]!, oBottom[j]!, oTop[j]!], [oBottom[i]!, oTop[j]!, oTop[i]!])
		faces.push([oTop[i]!, oTop[j]!, iTop[j]!], [oTop[i]!, iTop[j]!, iTop[i]!])
		faces.push([iFloor[i]!, iTop[j]!, iFloor[j]!], [iFloor[i]!, iTop[i]!, iTop[j]!])
	}
	faces.push([iFloor[0]!, iFloor[1]!, iFloor[2]!], [iFloor[0]!, iFloor[2]!, iFloor[3]!])
	return new MeshBase({ faces, vectors })
}

/** Manifold plate with a centered raised block of the given height and inner half-width. */
function embossedPlate(height: number, cx: number, innerHalf = 0.35): MeshBase {
	const outer: P2[] = [
		[cx - 5, -5],
		[cx + 5, -5],
		[cx + 5, 5],
		[cx - 5, 5],
	]
	const inner: P2[] = [
		[cx - innerHalf, -innerHalf],
		[cx + innerHalf, -innerHalf],
		[cx + innerHalf, innerHalf],
		[cx - innerHalf, innerHalf],
	]
	const zBase = 12
	const zTop = zBase + height
	const vectors: ReturnType<typeof v3>[] = []
	const index = (x: number, y: number, z: number) => {
		vectors.push(v3(x, y, z))
		return vectors.length - 1
	}
	const oBottom = outer.map(([x, y]) => index(x, y, 9.5))
	const oTop = outer.map(([x, y]) => index(x, y, zBase))
	const iBottom = inner.map(([x, y]) => index(x, y, zBase))
	const iTop = inner.map(([x, y]) => index(x, y, zTop))
	const faces: [number, number, number][] = []
	faces.push([oBottom[0]!, oBottom[2]!, oBottom[1]!], [oBottom[0]!, oBottom[3]!, oBottom[2]!])
	for (let i = 0; i < 4; i++) {
		const j = (i + 1) % 4
		faces.push([oBottom[i]!, oBottom[j]!, oTop[j]!], [oBottom[i]!, oTop[j]!, oTop[i]!])
		faces.push([oTop[i]!, oTop[j]!, iBottom[j]!], [oTop[i]!, iBottom[j]!, iBottom[i]!])
		faces.push([iBottom[i]!, iBottom[j]!, iTop[j]!], [iBottom[i]!, iTop[j]!, iTop[i]!])
	}
	faces.push([iTop[0]!, iTop[1]!, iTop[2]!], [iTop[0]!, iTop[2]!, iTop[3]!])
	return new MeshBase({ faces, vectors })
}

/** Inline gauge: 0.6 mm wall, 0.7 mm pin, 0.4 mm slot, 0.3 mm raised/recessed mark. */
function gaugeFixture(): MeshBase {
	const wall = box({ radius: v3(2, 6, 0.3), center: v3(-18, 0, 0.3) })
	const pin = box({ radius: v3(0.35, 0.35, 3), center: v3(-8, 0, 3) })
	const slotted = extrudePolygon(
		[
			[-10, 0],
			[10, 0],
			[10, 12],
			[0.2, 12],
			[0.2, 6],
			[-0.2, 6],
			[-0.2, 12],
			[-10, 12],
		],
		10,
		14
	)
	const embossed = embossedPlate(0.3, 24)
	const recessed = recessedPlate(0.3, 40)
	return mergeMeshes(wall, pin, slotted, embossed, recessed)
}

describe('print feature analysis on real geometry', () => {
	it('locates wall, pin, slot and mark findings in the part frame and resolves slots from build coordinates', () => {
		const fixture = gaugeFixture()
		const profile = {
			minWallMm: 1,
			minPinMm: 1,
			minSlotMm: 0.8,
			minEmbossMm: 0.5,
			minEngraveMm: 0.5,
		}
		const report = analyzePrintFeatures(fixture, { profile, diagnostics: 'silent' })
		expect(report.counts).toEqual({ wall: 2, pin: 1, slot: 1, embossed: 1, engraved: 1 })
		expect(report.measurements).toHaveLength(6)
		expect(report.findings.map((finding) => finding.kind)).toEqual([
			'wall',
			'wall',
			'pin',
			'slot',
			'embossed',
			'engraved',
		])
		const walls = report.findings.filter((finding) => finding.kind === 'wall')
		const pin = report.findings.find((finding) => finding.kind === 'pin')!
		const slot = report.findings.find((finding) => finding.kind === 'slot')!
		const emboss = report.findings.find((finding) => finding.kind === 'embossed')!
		const engrave = report.findings.find((finding) => finding.kind === 'engraved')!
		expect(walls).toHaveLength(2)
		for (const wall of walls) {
			expect(wall.measuredMm).toBeCloseTo(0.6, 2)
			expect(wall.thresholdMm).toBe(1)
			expect(wall.deficitMm).toBeCloseTo(0.4, 2)
		}
		expect(pin.measuredMm).toBeCloseTo(0.7, 2)
		expect(pin.sampleCount).toBe(24)
		expect(pin.thresholdMm).toBe(1)
		expect(slot.measuredMm).toBeCloseTo(0.4, 2)
		expect(slot.thresholdMm).toBe(0.8)
		expect(emboss.measuredMm).toBeCloseTo(0.3, 2)
		expect(emboss.thresholdMm).toBe(0.5)
		expect(engrave.measuredMm).toBeCloseTo(0.3, 2)
		expect(engrave.thresholdMm).toBe(0.5)
		for (const finding of report.findings) {
			expect(finding.uncertaintyMm).toBeGreaterThan(0)
			expect(finding.deficitMm).toBeGreaterThan(0)
			expect(finding.locationBuildFrame).toHaveLength(3)
		}

		const angle = Math.PI / 4
		const cos = Math.cos(angle)
		const sin = Math.sin(angle)
		const frame = frameBase({
			origin: [10, 20, 30],
			z: [sin, 0, cos],
			xHint: [cos, 0, -sin],
		})
		const rotated = analyzePrintFeatures(frame.place(fixture), {
			profile,
			partFrame: frame,
			diagnostics: 'silent',
		})
		expect(rotated.counts).toEqual(report.counts)
		expect(rotated.findings).toHaveLength(report.findings.length)
		const used = new Set<string>()
		for (const baseFinding of report.findings) {
			const match = rotated.findings.find((candidate) => {
				if (used.has(candidate.id) || candidate.kind !== baseFinding.kind) return false
				const d = Math.hypot(
					candidate.location[0] - baseFinding.location[0],
					candidate.location[1] - baseFinding.location[1],
					candidate.location[2] - baseFinding.location[2]
				)
				return d <= 0.05
			})
			expect(match).toBeDefined()
			used.add(match!.id)
			expect(match!.measuredMm).toBeCloseTo(baseFinding.measuredMm, 2)
			expect(match!.sampleCount).toBe(baseFinding.sampleCount)
			for (let axis = 0; axis < 3; axis++) {
				expect(match!.bounds.min[axis]).toBeCloseTo(baseFinding.bounds.min[axis]!, 1)
				expect(match!.bounds.max[axis]).toBeCloseTo(baseFinding.bounds.max[axis]!, 1)
			}
		}

		const unresolved = analyzePrintFeatures(fixture, {
			profile,
			resolutionMm: 0.5,
			diagnostics: 'silent',
		})
		expect(unresolved.unresolved.some((finding) => finding.kind === 'slot')).toBe(true)
		expect(unresolved.unresolved[0]?.requiredRefinementMm).toBeLessThan(0.5)
	})

	it('gauge demo builds valid geometry, reports constraints and emits viewer diagnostics', async () => {
		const raw = (await import('../../press/demos/print-feature-gauge.sculpt')) as Record<
			string,
			unknown
		>
		const fn = parameterizedExports(raw).default as (args?: Record<string, unknown>) => unknown
		const outcome = await withDiagnostics(async () => fn({}))
		const mesh = (await resolveComputable(outcome.value)) as AMesh
		const stats = mesh.analyze()
		expect(stats.isWatertight).toBe(true)
		expect(stats.signedVolume).toBeGreaterThan(0)
		expect(outcome.diagnostics.some((entry) => entry.source === 'print-feature-analysis')).toBe(
			true
		)
		expect(outcome.diagnostics.some((entry) => entry.code === 'print-feature-below-minimum')).toBe(
			true
		)
		expect(outcome.diagnostics.some((entry) => entry.severity === 'info')).toBe(true)
	})
})
