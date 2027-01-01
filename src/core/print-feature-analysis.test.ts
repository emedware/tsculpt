import earcut from 'earcut'
import { describe, expect, it } from 'vitest'
import type { Computation } from './computed'
import { withDiagnostics } from './diagnostics'
import { box, cylinder } from './geometries'
import { frameBase } from './local-coordinate-frames'
import {
	PRINT_PROCESS_PROFILES,
	type PrintFeatureProfile,
	analyzePrintFeatures,
	standardPrintFeatureHostRequest,
} from './print-feature-analysis'
import { v3 } from './types/builders'
import { type AMesh, MeshBase } from './types/mesh'

type P2 = [number, number]

/** Closed extruded polygon mesh (CCW points), top at z1 and bottom at z0. */
function extrudePolygon(points: P2[], z0: number, z1: number): MeshBase {
	const flat = points.flat()
	const indices = earcut(flat)
	const vectors = [...points.map(([x, y]) => v3(x, y, z0)), ...points.map(([x, y]) => v3(x, y, z1))]
	const faces: [number, number, number][] = []
	const n = points.length
	for (let i = 0; i < indices.length; i += 3) {
		const a = indices[i]!
		const b = indices[i + 1]!
		const c = indices[i + 2]!
		faces.push([n + a, n + b, n + c])
		faces.push([a, c, b])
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
		for (const face of mesh.faces) {
			faces.push([face[0] + offset, face[1] + offset, face[2] + offset])
		}
	}
	return new MeshBase({ faces, vectors })
}

/** Plate 12x12 with a rectangular pocket 5x5 x depth (centered). */
function recessedPlate(depth: number): MeshBase {
	const outer: P2[] = [
		[-6, -6],
		[6, -6],
		[6, 6],
		[-6, 6],
	]
	const inner: P2[] = [
		[-2.5, -2.5],
		[2.5, -2.5],
		[2.5, 2.5],
		[-2.5, 2.5],
	]
	const zTop = 4
	const zFloor = zTop - depth
	const vectors: ReturnType<typeof v3>[] = []
	const index = (x: number, y: number, z: number) => {
		vectors.push(v3(x, y, z))
		return vectors.length - 1
	}
	const oBottom = outer.map(([x, y]) => index(x, y, 0))
	const oTop = outer.map(([x, y]) => index(x, y, zTop))
	const iFloor = inner.map(([x, y]) => index(x, y, zFloor))
	const iTop = inner.map(([x, y]) => index(x, y, zTop))
	const faces: [number, number, number][] = []
	// bottom (-Z)
	faces.push([oBottom[0]!, oBottom[2]!, oBottom[1]!], [oBottom[0]!, oBottom[3]!, oBottom[2]!])
	// outer sides
	for (let i = 0; i < 4; i++) {
		const j = (i + 1) % 4
		faces.push([oBottom[i]!, oBottom[j]!, oTop[j]!], [oBottom[i]!, oTop[j]!, oTop[i]!])
	}
	// top rim ring (+Z)
	for (let i = 0; i < 4; i++) {
		const j = (i + 1) % 4
		faces.push([oTop[i]!, oTop[j]!, iTop[j]!], [oTop[i]!, iTop[j]!, iTop[i]!])
	}
	// pocket floor (+Z)
	faces.push([iFloor[0]!, iFloor[1]!, iFloor[2]!], [iFloor[0]!, iFloor[2]!, iFloor[3]!])
	// pocket side walls (normals into the pocket)
	for (let i = 0; i < 4; i++) {
		const j = (i + 1) % 4
		faces.push([iFloor[i]!, iTop[j]!, iFloor[j]!], [iFloor[i]!, iTop[i]!, iTop[j]!])
	}
	return new MeshBase({ faces, vectors })
}

/** Plate 12x12 with a raised block of given height and inner half-width on its base top face. */
function embossedPlate(height: number, innerHalf = 2.5): MeshBase {
	const outer: P2[] = [
		[-6, -6],
		[6, -6],
		[6, 6],
		[-6, 6],
	]
	const inner: P2[] = [
		[-innerHalf, -innerHalf],
		[innerHalf, -innerHalf],
		[innerHalf, innerHalf],
		[-innerHalf, innerHalf],
	]
	const zBase = 1
	const zTop = zBase + height
	const vectors: ReturnType<typeof v3>[] = []
	const index = (x: number, y: number, z: number) => {
		vectors.push(v3(x, y, z))
		return vectors.length - 1
	}
	const oBottom = outer.map(([x, y]) => index(x, y, 0))
	const oTop = outer.map(([x, y]) => index(x, y, zBase))
	const iBottom = inner.map(([x, y]) => index(x, y, zBase))
	const iTop = inner.map(([x, y]) => index(x, y, zTop))
	const faces: [number, number, number][] = []
	faces.push([oBottom[0]!, oBottom[2]!, oBottom[1]!], [oBottom[0]!, oBottom[3]!, oBottom[2]!])
	for (let i = 0; i < 4; i++) {
		const j = (i + 1) % 4
		faces.push([oBottom[i]!, oBottom[j]!, oTop[j]!], [oBottom[i]!, oTop[j]!, oTop[i]!])
	}
	// shelf ring (+Z)
	for (let i = 0; i < 4; i++) {
		const j = (i + 1) % 4
		faces.push([oTop[i]!, oTop[j]!, iBottom[j]!], [oTop[i]!, iBottom[j]!, iBottom[i]!])
	}
	// raised block sides (outward)
	for (let i = 0; i < 4; i++) {
		const j = (i + 1) % 4
		faces.push([iBottom[i]!, iBottom[j]!, iTop[j]!], [iBottom[i]!, iTop[j]!, iTop[i]!])
	}
	// raised top (+Z)
	faces.push([iTop[0]!, iTop[1]!, iTop[2]!], [iTop[0]!, iTop[2]!, iTop[3]!])
	return new MeshBase({ faces, vectors })
}

/** Manifold 10x10x2.5 mm plate with a centered rectangular raised or recessed mark. */
function markedPlate(
	kind: 'embossed' | 'engraved',
	halfX: number,
	halfY: number,
	height: number
): MeshBase {
	const outer: P2[] = [
		[-5, -5],
		[5, -5],
		[5, 5],
		[-5, 5],
	]
	const inner: P2[] = [
		[-halfX, -halfY],
		[halfX, -halfY],
		[halfX, halfY],
		[-halfX, halfY],
	]
	const zTop = 2.5
	const vectors: ReturnType<typeof v3>[] = []
	const index = (x: number, y: number, z: number) => {
		vectors.push(v3(x, y, z))
		return vectors.length - 1
	}
	const oBottom = outer.map(([x, y]) => index(x, y, 0))
	const oTop = outer.map(([x, y]) => index(x, y, zTop))
	const faces: [number, number, number][] = []
	faces.push([oBottom[0]!, oBottom[2]!, oBottom[1]!], [oBottom[0]!, oBottom[3]!, oBottom[2]!])
	if (kind === 'embossed') {
		const iBottom = inner.map(([x, y]) => index(x, y, zTop))
		const iTop = inner.map(([x, y]) => index(x, y, zTop + height))
		for (let i = 0; i < 4; i++) {
			const j = (i + 1) % 4
			faces.push([oBottom[i]!, oBottom[j]!, oTop[j]!], [oBottom[i]!, oTop[j]!, oTop[i]!])
			faces.push([oTop[i]!, oTop[j]!, iBottom[j]!], [oTop[i]!, iBottom[j]!, iBottom[i]!])
			faces.push([iBottom[i]!, iBottom[j]!, iTop[j]!], [iBottom[i]!, iTop[j]!, iTop[i]!])
		}
		faces.push([iTop[0]!, iTop[1]!, iTop[2]!], [iTop[0]!, iTop[2]!, iTop[3]!])
	} else {
		const iFloor = inner.map(([x, y]) => index(x, y, zTop - height))
		const iTop = inner.map(([x, y]) => index(x, y, zTop))
		for (let i = 0; i < 4; i++) {
			const j = (i + 1) % 4
			faces.push([oBottom[i]!, oBottom[j]!, oTop[j]!], [oBottom[i]!, oTop[j]!, oTop[i]!])
			faces.push([oTop[i]!, oTop[j]!, iTop[j]!], [oTop[i]!, iTop[j]!, iTop[i]!])
			faces.push([iFloor[i]!, iTop[j]!, iFloor[j]!], [iFloor[i]!, iTop[i]!, iTop[j]!])
		}
		faces.push([iFloor[0]!, iFloor[1]!, iFloor[2]!], [iFloor[0]!, iFloor[2]!, iFloor[3]!])
	}
	return new MeshBase({ faces, vectors })
}

/** Closed block with an open slot of the given width from the top. */
function slottedBlock(width: number): MeshBase {
	const half = width / 2
	return extrudePolygon(
		[
			[-10, 0],
			[10, 0],
			[10, 12],
			[half, 12],
			[half, 6],
			[-half, 6],
			[-half, 12],
			[-10, 12],
		],
		0,
		4
	)
}

function pin(diameter: number): MeshBase {
	return box({ radius: v3(diameter / 2, diameter / 2, 4) })
}

const FINDING_KINDS = ['wall', 'pin', 'slot', 'embossed', 'engraved'] as const

describe('standard print-feature host declaration', () => {
	it.each(['mysettings.profile', 'other.settings.profile', 'Settings.profile'])(
		'does not resolve settings.profile from the unrelated path %s',
		(path) => {
			expect(
				standardPrintFeatureHostRequest(
					{ processProfile: 'settings.profile' },
					{ [path]: 'sla' },
					'part'
				)
			).toBeUndefined()
		}
	)

	it('does not resolve a dotted declaration relative to another group', () => {
		expect(
			standardPrintFeatureHostRequest(
				{ processProfile: 'settings.profile' },
				{ other: { settings: { profile: 'sla' } } },
				'part'
			)
		).toBeUndefined()
	})

	it('resolves nested property paths from nested or flat dotted model values', () => {
		expect(
			standardPrintFeatureHostRequest(
				{ processProfile: 'settings.Process profile' },
				{ settings: { 'Process profile': 'sla' } },
				'part'
			)
		).toEqual({ profile: 'sla', label: 'part' })
		expect(
			standardPrintFeatureHostRequest(
				{ processProfile: 'settings.processProfile' },
				{ 'settings.processProfile': 'fdm-fine' },
				'part'
			)
		).toEqual({ profile: 'fdm-fine', label: 'part' })
		expect(
			standardPrintFeatureHostRequest(
				{ processProfile: 'processProfile' },
				{ settings: { processProfile: 'sla' } },
				'part'
			)
		).toEqual({ profile: 'sla', label: 'part' })
	})
})

describe('print feature analysis', () => {
	it('resolves composed geometry before analysis', async () => {
		const fixture = box({ radius: v3(5, 5, 0.3) })
		const composed: Computation<AMesh> = {
			compute: async () => fixture,
			invalidate() {},
			onInvalidate: () => () => {},
		}
		const report = await analyzePrintFeatures(composed, {
			profile: { minWallMm: 1 },
			diagnostics: 'silent',
		})
		const wall = report.findings.find((finding) => finding.kind === 'wall')
		expect(wall).toBeDefined()
		expect(wall!.measuredMm).toBeCloseTo(0.6, 3)
		expect(wall!.status).toBe('below-minimum')
	})

	it('highlights a 0.6 mm wall against a 1 mm limit even when the mesh is not watertight', () => {
		const fixture = box({ radius: v3(5, 5, 0.3) })
		const report = analyzePrintFeatures(fixture, {
			profile: { minWallMm: 1 },
			diagnostics: 'silent',
		})
		const wall = report.findings.find((finding) => finding.kind === 'wall')
		expect(wall).toBeDefined()
		expect(wall!.measuredMm).toBeCloseTo(0.6, 3)
		expect(wall!.thresholdMm).toBe(1)
		expect(wall!.deficitMm).toBeCloseTo(0.4, 3)
		expect(wall!.status).toBe('below-minimum')
		expect(wall!.uncertaintyMm).toBeGreaterThan(0)
		expect(wall!.location).toHaveLength(3)
		expect(report.ok).toBe(false)
		expect(report.status).toBe('below-minimum')

		// Remove one side triangle: the analyse still reports the wall while
		// mesh validity is reported separately.
		const open = new MeshBase({
			faces: fixture.faces.slice(1),
			vectors: fixture.vectors,
		})
		const openReport = analyzePrintFeatures(open, {
			profile: { minWallMm: 1 },
			diagnostics: 'silent',
		})
		expect(openReport.mesh.isWatertight).toBe(false)
		expect(openReport.findings.some((finding) => finding.kind === 'wall')).toBe(true)
	})

	it('finds a hollow shell wall and a weak pin section', () => {
		const hollow = box({ radius: v3(5, 5, 5) }).shell(0.6)
		const shellReport = analyzePrintFeatures(hollow, {
			profile: { minWallMm: 1 },
			diagnostics: 'silent',
		})
		expect(
			shellReport.findings.some(
				(finding) => finding.kind === 'wall' && Math.abs(finding.measuredMm - 0.6) < 0.05
			)
		).toBe(true)

		const pinReport = analyzePrintFeatures(pin(0.7), {
			profile: { minPinMm: 1 },
			diagnostics: 'silent',
		})
		const weakPin = pinReport.findings.find((finding) => finding.kind === 'pin')
		expect(weakPin).toBeDefined()
		expect(weakPin!.measuredMm).toBeCloseTo(0.7, 2)
		expect(weakPin!.thresholdMm).toBe(1)
		expect(weakPin!.deficitMm).toBeCloseTo(0.3, 2)
	})

	it('reports engraving and a narrow slot separately with their own thresholds', () => {
		const fixture = mergeMeshes(recessedPlate(0.3), slottedBlock(0.4))
		const profile: PrintFeatureProfile = { minEngraveMm: 0.5, minSlotMm: 0.8 }
		const report = analyzePrintFeatures(fixture, {
			profile,
			resolutionMm: 0.1,
			diagnostics: 'silent',
		})
		const engrave = report.findings.find((finding) => finding.kind === 'engraved')
		const slot = report.findings.find((finding) => finding.kind === 'slot')
		expect(engrave).toBeDefined()
		expect(engrave!.measuredMm).toBeCloseTo(0.3, 3)
		expect(engrave!.thresholdMm).toBe(0.5)
		expect(engrave!.deficitMm).toBeCloseTo(0.2, 3)
		expect(slot).toBeDefined()
		expect(slot!.measuredMm).toBeCloseTo(0.4, 3)
		expect(slot!.thresholdMm).toBe(0.8)
		expect(slot!.deficitMm).toBeCloseTo(0.4, 3)
		expect(report.counts.slot).toBeGreaterThan(0)
		expect(report.counts.engraved).toBeGreaterThan(0)
	})

	it('reports an embossed detail against its own threshold', () => {
		const report = analyzePrintFeatures(embossedPlate(0.3), {
			profile: { minEmbossMm: 0.5 },
			diagnostics: 'silent',
		})
		const emboss = report.findings.find((finding) => finding.kind === 'embossed')
		expect(emboss).toBeDefined()
		expect(emboss!.measuredMm).toBeCloseTo(0.3, 3)
		expect(emboss!.thresholdMm).toBe(0.5)
		expect(emboss!.deficitMm).toBeCloseTo(0.2, 3)
	})

	it('does not report an embossed detail as a pin', () => {
		const report = analyzePrintFeatures(embossedPlate(0.3, 0.35), {
			profile: { minPinMm: 1, minEmbossMm: 0.5 },
			diagnostics: 'silent',
		})
		expect(report.counts.pin).toBe(0)
		expect(report.findings.some((finding) => finding.kind === 'pin')).toBe(false)
		const emboss = report.findings.find((finding) => finding.kind === 'embossed')
		expect(emboss?.measuredMm).toBeCloseTo(0.3, 3)
	})

	for (const kind of ['embossed', 'engraved'] as const) {
		it(`keeps the ${kind} threshold when detail faces precede the base`, () => {
			const profile = { minEmbossMm: 0.5, minEngraveMm: 0.7 }
			const threshold = kind === 'embossed' ? profile.minEmbossMm : profile.minEngraveMm
			const plate = markedPlate(kind, 1.5, 2.5, 0.3)
			const reversed = new MeshBase({ vectors: plate.vectors, faces: [...plate.faces].reverse() })
			for (const part of [plate, reversed]) {
				const report = analyzePrintFeatures(part, { profile, diagnostics: 'silent' })
				expect(report.findings.map((finding) => finding.kind)).toEqual([kind])
				const mark = report.findings[0]!
				expect(mark.measuredMm).toBeCloseTo(0.3, 3)
				expect(mark.thresholdMm).toBe(threshold)
				expect(mark.deficitMm).toBeCloseTo(threshold - 0.3, 3)
			}
		})
	}

	it('keeps embossed and engraved marks under diagonal and near-diagonal build frames', () => {
		const invSqrt3 = 1 / Math.sqrt(3)
		const frames = [
			frameBase({
				origin: [10, 20, 30],
				z: [invSqrt3, invSqrt3, invSqrt3],
				xHint: [1, -1, 0],
			}),
			frameBase({
				origin: [10, 20, 30],
				z: [invSqrt3, -invSqrt3, invSqrt3],
				xHint: [1, 1, 0],
			}),
			frameBase({
				origin: [10, 20, 30],
				z: [0.577, 0.577, 0.578],
				xHint: [1, -1, 0],
			}),
		]
		const cases: {
			kind: 'embossed' | 'engraved'
			halfX: number
			halfY: number
			profile: PrintFeatureProfile
		}[] = [
			{ kind: 'embossed', halfX: 0.35, halfY: 0.35, profile: { minEmbossMm: 0.5 } },
			{ kind: 'engraved', halfX: 1.5, halfY: 2.5, profile: { minEngraveMm: 0.5 } },
		]
		for (const { kind, halfX, halfY, profile } of cases) {
			const part = markedPlate(kind, halfX, halfY, 0.3)
			const base = analyzePrintFeatures(part, { profile, diagnostics: 'silent' })
			expect(base.counts).toEqual({
				wall: 0,
				pin: 0,
				slot: 0,
				embossed: kind === 'embossed' ? 1 : 0,
				engraved: kind === 'engraved' ? 1 : 0,
			})
			const baseMark = base.findings.find((finding) => finding.kind === kind)!
			expect(baseMark.measuredMm).toBeCloseTo(0.3, 3)
			for (const frame of frames) {
				const rotated = analyzePrintFeatures(frame.place(part), {
					profile,
					partFrame: frame,
					diagnostics: 'silent',
				})
				expect(rotated.counts).toEqual(base.counts)
				expect(rotated.findings.map((finding) => finding.kind)).toEqual([kind])
				const rotatedMark = rotated.findings[0]!
				expect(rotatedMark.measuredMm).toBeCloseTo(baseMark.measuredMm, 3)
				expect(rotatedMark.thresholdMm).toBe(baseMark.thresholdMm)
				for (let axis = 0; axis < 3; axis++) {
					expect(rotatedMark.location[axis]).toBeCloseTo(baseMark.location[axis]!, 2)
					expect(rotatedMark.bounds.min[axis]).toBeCloseTo(baseMark.bounds.min[axis]!, 2)
					expect(rotatedMark.bounds.max[axis]).toBeCloseTo(baseMark.bounds.max[axis]!, 2)
				}
			}
		}
	})

	it('keeps one complete pin with full bounds and no spurious walls across slice rounding boundaries', () => {
		const report = analyzePrintFeatures(box({ radius: v3(0.35, 0.35, 3), center: v3(0, 0, 3) }), {
			profile: { minWallMm: 1, minPinMm: 1 },
			diagnostics: 'silent',
		})
		expect(report.counts.pin).toBe(1)
		expect(report.findings.filter((finding) => finding.kind === 'pin')).toHaveLength(1)
		expect(report.measurements.filter((finding) => finding.kind === 'wall')).toHaveLength(0)
		const pinFinding = report.findings.find((finding) => finding.kind === 'pin')!
		expect(pinFinding.measuredMm).toBeCloseTo(0.7, 3)
		expect(pinFinding.sampleCount).toBe(24)
		expect(pinFinding.bounds.min[2]).toBeCloseTo(0, 3)
		expect(pinFinding.bounds.max[2]).toBeCloseTo(6, 3)

		const cylinderReport = analyzePrintFeatures(
			cylinder({ radius: 0.35, height: 6, segments: 24, center: v3(0, 0, 3) }),
			{ profile: { minPinMm: 1 }, diagnostics: 'silent' }
		)
		expect(cylinderReport.counts.pin).toBe(1)
		expect(cylinderReport.counts.wall).toBe(0)
		const cylinderPin = cylinderReport.findings.find((finding) => finding.kind === 'pin')!
		expect(cylinderPin.measuredMm).toBeCloseTo(0.7, 1)
		expect(cylinderPin.sampleCount).toBeGreaterThan(20)
		expect(cylinderPin.bounds.min[2]).toBeCloseTo(0, 2)
		expect(cylinderPin.bounds.max[2]).toBeCloseTo(6, 2)
	})

	it('keeps wall and pin widths, counts, locations and bounds under 45° rotations', () => {
		const angle = Math.PI / 4
		const cos = Math.cos(angle)
		const sin = Math.sin(angle)
		const fixtures: { name: string; mesh: AMesh; frame: ReturnType<typeof frameBase> }[] = [
			{
				name: 'pin about Y',
				mesh: box({ radius: v3(0.35, 0.35, 1.5), center: v3(0, 0, 1.5) }),
				frame: frameBase({
					origin: [4, -2, 7],
					z: [sin, 0, cos],
					xHint: [cos, 0, -sin],
				}),
			},
			{
				name: 'pin about Z',
				mesh: box({ radius: v3(0.35, 0.35, 1.5), center: v3(0, 0, 1.5) }),
				frame: frameBase({ origin: [1, 2, 3], z: [0, 0, 1], xHint: [cos, sin, 0] }),
			},
			{
				name: 'wall about Y',
				mesh: box({ radius: v3(2, 6, 0.3), center: v3(0, 0, 0.3) }),
				frame: frameBase({
					origin: [-3, 5, 2],
					z: [sin, 0, cos],
					xHint: [cos, 0, -sin],
				}),
			},
			{
				name: 'wall about Z',
				mesh: box({ radius: v3(2, 6, 0.3), center: v3(0, 0, 0.3) }),
				frame: frameBase({ origin: [3, -5, 2], z: [0, 0, 1], xHint: [cos, sin, 0] }),
			},
		]
		for (const { mesh, frame } of fixtures) {
			const profile = { minWallMm: 1, minPinMm: 1 }
			const base = analyzePrintFeatures(mesh, { profile, diagnostics: 'silent' })
			const rotated = analyzePrintFeatures(frame.place(mesh), {
				profile,
				partFrame: frame,
				diagnostics: 'silent',
			})
			expect(rotated.counts).toEqual(base.counts)
			expect(rotated.findings).toHaveLength(base.findings.length)
			for (const kind of ['wall', 'pin'] as const) {
				const baseItems = base.findings
					.filter((finding) => finding.kind === kind)
					.sort((a, b) => a.location[0] - b.location[0])
				const rotatedItems = rotated.findings
					.filter((finding) => finding.kind === kind)
					.sort((a, b) => a.location[0] - b.location[0])
				expect(rotatedItems).toHaveLength(baseItems.length)
				for (let index = 0; index < baseItems.length; index++) {
					const a = baseItems[index]!
					const b = rotatedItems[index]!
					expect(b.measuredMm).toBeCloseTo(a.measuredMm, 3)
					expect(b.sampleCount).toBe(a.sampleCount)
					for (let axis = 0; axis < 3; axis++) {
						expect(b.location[axis]).toBeCloseTo(a.location[axis]!, 2)
						expect(b.bounds.min[axis]).toBeCloseTo(a.bounds.min[axis]!, 2)
						expect(b.bounds.max[axis]).toBeCloseTo(a.bounds.max[axis]!, 2)
					}
				}
			}
		}
	})

	it('returns an unresolved narrow-slot measurement with the required refinement', () => {
		const report = analyzePrintFeatures(slottedBlock(0.4), {
			profile: { minSlotMm: 0.8 },
			resolutionMm: 0.5,
			diagnostics: 'silent',
		})
		expect(report.ok).toBe(false)
		expect(report.status).toBe('unresolved')
		const unresolved = report.unresolved.find((finding) => finding.kind === 'slot')
		expect(unresolved).toBeDefined()
		expect(unresolved!.status).toBe('unresolved')
		expect(unresolved!.measuredMm).toBeCloseTo(0.4, 3)
		expect(unresolved!.requiredRefinementMm).toBeLessThan(0.5)
		expect(unresolved!.requiredRefinementMm).toBeGreaterThan(0)
	})

	it('keeps measurements in the part frame under a rotated build frame', () => {
		const part = recessedPlate(0.3)
		const base = analyzePrintFeatures(part, {
			profile: { minEngraveMm: 0.5 },
			diagnostics: 'silent',
		})
		const frame = frameBase({
			origin: [12, -4, 7],
			z: [0, 1, 0],
			xHint: [1, 0, 0],
		})
		const placed = frame.place(part)
		const rotated = analyzePrintFeatures(placed, {
			profile: { minEngraveMm: 0.5 },
			partFrame: frame,
			diagnostics: 'silent',
		})
		const baseMark = base.findings.find((finding) => finding.kind === 'engraved')!
		const rotatedMark = rotated.findings.find((finding) => finding.kind === 'engraved')!
		expect(rotatedMark.measuredMm).toBeCloseTo(baseMark.measuredMm, 3)
		for (let axis = 0; axis < 3; axis++) {
			expect(rotatedMark.location[axis]).toBeCloseTo(baseMark.location[axis]!, 2)
		}
		expect(rotatedMark.locationBuildFrame).not.toEqual(baseMark.locationBuildFrame)
		expect(rotated.partFrame).toEqual({
			origin: [12, -4, 7],
			xAxis: [1, 0, 0],
			yAxis: [0, 0, -1],
			zAxis: [0, 1, 0],
			handedness: 1,
		})
	})

	it('keeps profile thresholds scoped to each evaluation and records diagnostics', async () => {
		const fixture = slottedBlock(0.4)
		const strict = analyzePrintFeatures(fixture, {
			profile: { minSlotMm: 0.8 },
			diagnostics: 'silent',
		})
		const loose = analyzePrintFeatures(fixture, {
			profile: { minSlotMm: 0.2 },
			diagnostics: 'silent',
		})
		expect(strict.profile.minSlotMm).toBe(0.8)
		expect(loose.profile.minSlotMm).toBe(0.2)
		expect(strict.findings.some((finding) => finding.kind === 'slot')).toBe(true)
		expect(loose.findings.some((finding) => finding.kind === 'slot')).toBe(false)
		expect(PRINT_PROCESS_PROFILES.fdm!.minWallMm).toBeGreaterThan(0)

		const outcome = await withDiagnostics(async () => {
			return analyzePrintFeatures(fixture, {
				profile: { minSlotMm: 0.8 },
				diagnostics: 'auto',
			})
		})
		expect(
			outcome.diagnostics.some((diagnostic) => diagnostic.code === 'print-feature-below-minimum')
		).toBe(true)
		expect(
			outcome.diagnostics.some((diagnostic) => diagnostic.source === 'print-feature-analysis')
		).toBe(true)
	})

	it('exposes the documented feature kinds and validates malformed options', () => {
		expect([...FINDING_KINDS]).toEqual(['wall', 'pin', 'slot', 'embossed', 'engraved'])
		const fixture = slottedBlock(0.4)
		expect(() => analyzePrintFeatures(fixture, { resolutionMm: 0, diagnostics: 'silent' })).toThrow(
			/resolutionMm/
		)
		expect(() =>
			analyzePrintFeatures(fixture, { profile: 'unknown-process', diagnostics: 'silent' })
		).toThrow(/unknown process profile/)
		expect(() =>
			analyzePrintFeatures(fixture, { profile: { minSlotMm: -1 }, diagnostics: 'silent' })
		).toThrow(/minSlotMm/)
	})
})
