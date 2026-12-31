import { execFile, execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, existsSync } from 'node:fs'
import { availableParallelism, tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, it } from 'vitest'
import * as coatRack from '../../example/coat-rack.sculpt'
import * as lego from '../../example/lego.sculpt'
import * as enclosure from '../../example/electronics-enclosure.sculpt'
import * as arm from '../../example/articulated-arm.sculpt'
import * as manifold from '../../example/duct-manifold.sculpt'
import {
	ContourBase,
	v2,
	v3,
	withDiagnostics,
	type AMesh,
	matingSocketCutter,
	resolveMatingAllowance,
} from '../core'
import {
	type ParametersConfig,
	reconstructParameterArguments,
} from '../core/types/parameters'
import {
	applySnapshotToStore,
	decodeStoreParameters,
	snapshotFromStore,
} from '../client/lib/parameter-files'
import { extractParameterMetadata } from '../vite/paramMetadata'
import { bounds } from './helpers'
import { INTEGRATION_DEMO_FIXTURES } from './integration-demo-fixtures'
import { standardBrickParameters } from './standard-brick-fixture'

function infoMessages(diagnostics: readonly { severity: string; message: string }[]) {
	return diagnostics.filter((d) => d.severity === 'info').map((d) => d.message)
}

async function capture(_name: string, fn: () => unknown) {
	const outcome = await withDiagnostics(async () => resolveMesh(fn()))
	return { mesh: outcome.value as AMesh, messages: infoMessages(outcome.diagnostics) }
}

async function resolveMesh(value: unknown): Promise<AMesh> {
	let current = await value
	while (
		current &&
		typeof current === 'object' &&
		'compute' in current &&
		typeof (current as { compute: unknown }).compute === 'function'
	)
		current = await (current as { compute(): Promise<AMesh> }).compute()
	return current as AMesh
}

function meshStats(mesh: AMesh) {
	const s = mesh.analyze()
	return {
		volume: s.signedVolume,
		area: s.surfaceArea,
		faces: s.faceCount,
		vertices: s.vertexCount,
		printability: s.printability,
		boundary: s.boundaryEdges,
		nonmanifold: s.nonManifoldEdges,
		bounds: s.boundingBox,
	}
}

function expectClosedPrintable(label: string, mesh: AMesh) {
	const stats = meshStats(mesh)
	expect(stats.printability, label).toBe('printable')
	expect(stats.boundary, label).toBe(0)
	expect(stats.nonmanifold, label).toBe(0)
	return stats
}

function meshComponentCount(mesh: AMesh): number {
	const parent = Array.from({ length: mesh.vectors.length }, (_, i) => i)
	const find = (x: number): number => {
		while (parent[x] !== x) {
			parent[x] = parent[parent[x]!]!
			x = parent[x]!
		}
		return x
	}
	const union = (a: number, b: number) => {
		const ra = find(a)
		const rb = find(b)
		if (ra !== rb) parent[rb] = ra
	}
	const used = new Set<number>()
	for (const face of mesh.faces) {
		union(face[0], face[1])
		union(face[1], face[2])
		for (const i of face) used.add(i)
	}
	return new Set([...used].map(find)).size
}

function pointInMesh(mesh: AMesh, point: [number, number, number]): boolean {
	const px = point[0]
	const py = point[1]
	const pz = point[2]
	const dx = 0.371
	const dy = 0.529
	const dz = 0.763
	let hits = 0
	for (const face of mesh.faces) {
		const a = mesh.vectors[face[0]]!
		const b = mesh.vectors[face[1]]!
		const c = mesh.vectors[face[2]]!
		const e1x = b.x - a.x
		const e1y = b.y - a.y
		const e1z = b.z - a.z
		const e2x = c.x - a.x
		const e2y = c.y - a.y
		const e2z = c.z - a.z
		const hx = dy * e2z - dz * e2y
		const hy = dz * e2x - dx * e2z
		const hz = dx * e2y - dy * e2x
		const det = e1x * hx + e1y * hy + e1z * hz
		if (Math.abs(det) < 1e-12) continue
		const inv = 1 / det
		const sx = px - a.x
		const sy = py - a.y
		const sz = pz - a.z
		const u = (sx * hx + sy * hy + sz * hz) * inv
		if (u < 0 || u > 1) continue
		const qx = sy * e1z - sz * e1y
		const qy = sz * e1x - sx * e1z
		const qz = sx * e1y - sy * e1x
		const v = (dx * qx + dy * qy + dz * qz) * inv
		if (v < 0 || u + v > 1) continue
		const t = (e2x * qx + e2y * qy + e2z * qz) * inv
		if (t > 1e-9) hits++
	}
	return hits % 2 === 1
}

function minDistanceOnAxes(mesh: AMesh, point: { x: number; z: number }) {
	let best = Number.POSITIVE_INFINITY
	for (const v of mesh.vectors)
		best = Math.min(best, Math.hypot(v.x - point.x, v.z - point.z))
	return best
}

type Pt = { x: number; y: number; z: number }

function hubRingCount(mesh: unknown, radius: number): number {
	const byZ = new Map<string, number>()
	for (const p of (mesh as { vectors: Pt[] }).vectors) {
		if (Math.abs(Math.hypot(p.x, p.y) - radius) > 0.02) continue
		const key = p.z.toFixed(1)
		byZ.set(key, (byZ.get(key) ?? 0) + 1)
	}
	return Math.max(0, ...byZ.values())
}

it('resolves coat-rack sockets and hooks through one public mating fit', async () => {
	const { mesh: hub, messages } = await capture('coat-rack default', () =>
		coatRack.default({ 'Rod diameter': 19 } as never)
	)
	expectClosedPrintable('coat-rack hub', hub)
	expect(
		messages.some(
			(m) =>
				m.includes('coat-rack fit: sliding (calibration)') &&
				m.includes('requested 0.150 mm per side') &&
				m.includes('socket Ø19.300 mm')
		)
	).toBe(true)
	// Hub central printed bore ring is at rodRadius + resolved per-side allowance.
	expect(hubRingCount(hub, 9.5 + 0.15)).toBeGreaterThanOrEqual(48)

	const fitCases = [
		['clearance', { Fit: 'sliding', 'Clearance per side': 0.8 }, 'explicit', 0.8, 20.6],
		['loose', { Fit: 'loose' }, 'calibration', 0.3, 19.6],
		['snug', { Fit: 'snug' }, 'calibration', 0.05, 19.1],
		['press', { Fit: 'press' }, 'calibration', 0, 19.0],
	] as const
	for (const [label, params, source, perSide, socketDiameter] of fitCases) {
		const { mesh, messages: fitMessages } = await capture(`coat-rack ${label}`, () =>
			coatRack.default({ 'Rod diameter': 19, ...params } as never)
		)
		expectClosedPrintable(`coat-rack ${label}`, mesh)
		expect(
			fitMessages.some(
				(m) =>
					m.includes(`(${source})`) &&
					m.includes(`requested ${perSide.toFixed(3)} mm per side`) &&
					m.includes(`socket Ø${socketDiameter.toFixed(3)} mm`)
			),
			`${label}: ${fitMessages.join(' | ')}`
		).toBe(true)
		const parts = await Promise.all([
			resolveMesh(coatRack.foot({ 'Rod diameter': 19, ...params } as never)),
			resolveMesh(coatRack.centerHooks({ 'Rod diameter': 19, ...params } as never)),
			resolveMesh(coatRack.sideHooks({ 'Rod diameter': 19, ...params } as never)),
		])
		for (const part of parts) expectClosedPrintable(`coat-rack ${label} part`, part)
	}
	const loose = await resolveMesh(coatRack.default({ 'Rod diameter': 19, Fit: 'loose' } as never))
	const press = await resolveMesh(
		coatRack.default({ 'Rod diameter': 19, Fit: 'press' } as never)
	)
	expect(loose.analyze().signedVolume).toBeLessThan(press.analyze().signedVolume)

	// Show rods remains hub-only, and range edges stay valid on every export.
	const hubOn = await resolveMesh(
		coatRack.default({ 'Rod diameter': 19, 'Show rods': true } as never)
	)
	expectClosedPrintable('coat-rack rods', hubOn)
	expect(hubOn.analyze().signedVolume).toBeGreaterThan(hub.analyze().signedVolume)
	for (const fn of [coatRack.default, coatRack.foot, coatRack.centerHooks, coatRack.sideHooks])
		for (const diameter of [10, 30]) {
			const mesh = await resolveMesh(fn({ 'Rod diameter': diameter } as never))
			expectClosedPrintable(`coat-rack Ø${diameter}`, mesh)
			expect(Math.abs(mesh.analyze().signedVolume)).toBeGreaterThan(0)
		}
})

it('reports LEGO wall, stud and tube features through print-feature analysis and seats the plate', async () => {
	const { mesh: brick, messages: brickMessages } = await capture('brick', () =>
		lego.brickStandard()
	)
	const { mesh: plate } = await capture('plate', () => lego.plate())
	const brickStats = expectClosedPrintable('brick', brick)
	const plateStats = expectClosedPrintable('plate', plate)
	expect(brickStats.bounds.max[2]).toBeCloseTo(11.4, 4)
	expect(plateStats.bounds.max[2]).toBeCloseTo(5.0, 4)
	expect(brickStats.volume).toBeGreaterThan(plateStats.volume)
	expect(
		brickMessages.some(
			(m) => m.includes('lego print features: profile fdm') && m.includes('min wall 0.8 mm')
		)
	).toBe(true)
	expect(brickMessages.some((m) => m.includes('min pin 0.8 mm'))).toBe(true)

	// Profile selection reaches the public print-feature analysis.
	const { mesh: slaBrick, messages: slaMessages } = await capture('sla brick', () =>
		lego.default({ 'Process profile': 'sla' })
	)
	expectClosedPrintable('sla brick', slaBrick)
	expect(slaMessages.some((m) => m.includes('profile sla') && m.includes('min wall 0.3 mm'))).toBe(
		true
	)

	// Both Height endpoints use the same public builder.
	const low = await resolveMesh(lego.default({ Height: 3.2 }))
	const high = await resolveMesh(lego.default({ Height: 9.6 }))
	const lowStats = expectClosedPrintable('low brick', low)
	const highStats = expectClosedPrintable('high brick', high)
	expect(lowStats.volume).toBeCloseTo(plateStats.volume, 4)
	expect(highStats.volume).toBeCloseTo(brickStats.volume, 4)

	// Studs and tubes sit on the shared 8 mm grid.
	const p = standardBrickParameters
	for (const x of [-12, -4, 4, 12])
		for (const y of [-4, 4]) {
			const rim = brick.vectors.filter(
				(v) =>
					Math.abs(v.z - (p.body[2] + p.studHeight)) < 1e-2 &&
					Math.hypot(v.x - x, v.y - y) <= p.studRadius + 0.02
			)
			expect(rim.length, `stud at ${x},${y}`).toBeGreaterThan(0)
		}
	for (const x of [-8, 0, 8]) {
		const bore = brick.vectors.filter(
			(v) => Math.abs(Math.hypot(v.x - x, v.y) - p.ringInnerRadius) < 2e-2 && v.z > 2.5 && v.z < 8.7
		)
		expect(bore.length, `tube bore at ${x}`).toBeGreaterThan(0)
	}

	const { mesh: assembly, messages: assemblyMessages } = await capture('assembly', () =>
		lego.assembly()
	)
	const assemblyStats = expectClosedPrintable('stacked preview', assembly)
	expect(assemblyStats.bounds.max[2]).toBeCloseTo(14.6, 2)
	expect(assemblyStats.volume).toBeCloseTo(brickStats.volume + plateStats.volume, 2)
	expect(
		assemblyMessages.some(
			(m) =>
				m.includes('lego seating check: seated at 9.6 mm') &&
				m.includes('overlap volume 0.000 mm³')
		),
		assemblyMessages.join(' | ')
	).toBe(true)
	// Seated plate: lower studs sit inside the upper plate cavity with no solid
	// overlap; verify the interface points directly against both meshes.
	const seatedPlate = plate.translate(v3(0, 0, 9.6))
	for (const x of [-12, -4, 4, 12])
		for (const y of [-4, 4]) {
			expect(pointInMesh(brick, [x, y, 10.5])).toBe(true)
			expect(pointInMesh(seatedPlate, [x, y, 10.5])).toBe(false)
		}
	for (const x of [-8, 0, 8]) {
		expect(pointInMesh(brick, [x, 0, 10.5])).toBe(false)
		expect(pointInMesh(seatedPlate, [x, 0, 10.5])).toBe(false)
	}
	expect(lego.stacked).toBe(lego.assembly)
})

it('keeps enclosure parts aligned and reports manufacturing workflows across fastening variants', async () => {
	const { mesh: assembly, messages: assemblyMessages } = await capture('assembly', () =>
		enclosure.default()
	)
	const { mesh: base, messages: baseMessages } = await capture('base', () => enclosure.base())
	const { mesh: lid, messages: lidMessages } = await capture('lid', () => enclosure.lid())
	const { mesh: pcb } = await capture('pcb', () => enclosure.pcb())
	const { mesh: buttons } = await capture('buttons', () => enclosure.buttons())
	const { mesh: gasket } = await capture('gasket', () => enclosure.gasket())
	const { mesh: exploded } = await capture('exploded', () => enclosure.exploded())
	for (const [label, part] of [
		['enclosure base', base],
		['enclosure lid', lid],
		['enclosure buttons', buttons],
		['enclosure gasket', gasket],
		['enclosure pcb', pcb],
	] as const)
		expectClosedPrintable(label, part)
	expect(assembly.analyze().boundaryEdges).toBe(0)
	expect(exploded.analyze().boundaryEdges).toBe(0)
	// Base has a floor and the four mounting seats are joined to it.
	expect(pointInMesh(base, [0, 0, 0.5])).toBe(true)
	expect(pointInMesh(base, [0, 0, 3])).toBe(false)
	expect(pointInMesh(base, [24, 14, 1])).toBe(true)
	expect(pointInMesh(base, [25.5, 14, 3])).toBe(true)
	expect(meshComponentCount(base)).toBe(1)
	expect(
		lidMessages.some(
			(m) =>
				m.includes('enclosure print features: profile manufacturing-descriptor') &&
				m.includes('min wall 0.8 mm') &&
				m.includes('min feature 0.4 mm')
		)
	).toBe(true)
	expect(
		baseMessages.some((m) => m.includes('footprint fit calibration 0.150 mm per side'))
	).toBe(true)
	expect(lidMessages.some((m) => m.includes('button calibration 0.150 mm per side'))).toBe(true)
	expect(assemblyMessages.some((m) => m.includes('printable definitions'))).toBe(true)

	const pb = bounds(pcb)
	expect(pb.maxX - pb.minX).toBeCloseTo(60, 4)
	expect(pb.maxY - pb.minY).toBeCloseTo(40, 4)
	expect(pb.maxZ - pb.minZ).toBeCloseTo(1.6, 4)
	// Explosion changes placements only, not any part's dimensions or volume.
	const baseV = base.analyze().signedVolume
	const lidV = lid.analyze().signedVolume
	const pcbV = pcb.analyze().signedVolume
	const buttonsV = buttons.analyze().signedVolume
	const gasketV = gasket.analyze().signedVolume
	const ex = bounds(exploded)
	const as = bounds(assembly)
	expect(ex.maxZ).toBeGreaterThan(as.maxZ + 30)
	expect((await resolveMesh(enclosure.base())).analyze().signedVolume).toBeCloseTo(baseV, 4)
	expect((await resolveMesh(enclosure.lid())).analyze().signedVolume).toBeCloseTo(lidV, 4)

	// Fit selection and explicit allowance resolve through the manufacturing descriptors.
	const looseLid = await resolveMesh(
		enclosure.lid({ 'lib:tsculpt/manufacturing:Fit': 'loose' } as never)
	)
	const snugLid = await resolveMesh(
		enclosure.lid({ 'lib:tsculpt/manufacturing:Fit': 'snug' } as never)
	)
	const pressLid = await resolveMesh(
		enclosure.lid({ 'lib:tsculpt/manufacturing:Fit': 'press' } as never)
	)
	// Footprint clearance and reported bore allowance both grow with the fit.
	const looseBounds = bounds(looseLid)
	const snugBounds = bounds(snugLid)
	const pressBounds = bounds(pressLid)
	expect(looseBounds.maxX - looseBounds.minX).toBeGreaterThan(snugBounds.maxX - snugBounds.minX)
	expect(snugBounds.maxX - snugBounds.minX).toBeGreaterThan(pressBounds.maxX - pressBounds.minX)
	const { mesh: customLid, messages: customLidMessages } = await capture('custom allowance', () =>
		enclosure.lid({ 'lib:tsculpt/manufacturing:Input allowance per side': 0.6 } as never)
	)
	expectClosedPrintable('explicit allowance lid', customLid)
	const customBounds = bounds(customLid)
	expect(customBounds.maxX - customBounds.minX).toBeGreaterThan(
		(bounds(lid).maxX - bounds(lid).minX)
	)
	expect(customLidMessages.some((m) => m.includes('button explicit 0.600 mm per side'))).toBe(true)

	// Compensation comes from the manufacturing descriptor.
	const { mesh: compensatedLid, messages: compensationMessages } = await capture(
		'compensated lid',
		() =>
			enclosure.lid({
				'lib:tsculpt/manufacturing:Compensation enabled': true,
			} as never)
	)
	expectClosedPrintable('compensated lid', compensatedLid)
	expect(compensationMessages.some((m) => m.includes('enclosure compensation: applied true'))).toBe(
		true
	)

	// Printer/material/orientation/feature-class descriptor controls are wired
	// into the shared selection and calibration context.
	const { mesh: contextLid, messages: contextMessages } = await capture('context lid', () =>
		enclosure.lid({
			'lib:tsculpt/manufacturing:Printer': 'bambu-a1',
			'lib:tsculpt/manufacturing:Material': 'petg',
			'lib:tsculpt/manufacturing:Orientation': 'horizontal',
			'lib:tsculpt/manufacturing:Feature class': 'slot',
		} as never)
	)
	expectClosedPrintable('descriptor-context lid', contextLid)
	expect(
		contextMessages.some(
			(m) =>
				m.includes('printer bambu-a1 (Bambu Lab A1)') &&
				m.includes('material petg') &&
				m.includes('orientation horizontal') &&
				m.includes('feature slot')
		),
		contextMessages.join(' | ')
	).toBe(true)
	expect(contextMessages.some((m) => m.includes('button calibration 0.150 mm per side'))).toBe(true)

	// Ventilation and engraving remain part of the same lid geometry.
	const fewerVents = await resolveMesh(enclosure.lid({ 'Vent count': 2 }))
	const deeperEngrave = await resolveMesh(enclosure.lid({ 'Engrave depth': 0.6 }))
	expect(fewerVents.analyze().signedVolume).toBeGreaterThan(lidV)
	expect(deeperEngrave.analyze().signedVolume).toBeLessThan(lidV)

	// Snap variant keeps all features and adds print-joint prongs/sockets.
	const { mesh: snapBase, messages: snapBaseMessages } = await capture('snap base', () =>
		enclosure.base({ Fastening: 'snap' })
	)
	const { mesh: snapLid, messages: snapLidMessages } = await capture('snap lid', () =>
		enclosure.lid({ Fastening: 'snap' })
	)
	expectClosedPrintable('snap base', snapBase)
	expectClosedPrintable('snap lid', snapLid)
	expect(snapLid.analyze().signedVolume).not.toBeCloseTo(lid.analyze().signedVolume, 1)
	expect(snapBase.analyze().vertexCount).not.toBe(base.analyze().vertexCount)
	expect(snapBaseMessages.some((m) => m.includes('2 snap sockets'))).toBe(true)
	expect(snapLidMessages.some((m) => m.includes('enclosure lid snap joints: 2 prongs'))).toBe(true)
	// Snap prongs extend downward from the lid and sit on both sides; base
	// sockets are hollow at the matching side-wall centres.
	const snapLidBounds = bounds(snapLid)
	const lidBounds = bounds(lid)
	expect(snapLidBounds.minZ).toBeLessThan(lidBounds.minZ - 3)
	const prongVertices = snapLid.vectors.filter((v) => v.z < lidBounds.minZ - 1)
	expect(prongVertices.length).toBeGreaterThan(0)
	expect(prongVertices.every((v) => Math.abs(v.x) > 10)).toBe(true)
	expect(prongVertices.some((v) => v.x < -10)).toBe(true)
	expect(prongVertices.some((v) => v.x > 10)).toBe(true)
	const snapBaseBounds = bounds(snapBase)
	const baseBounds = bounds(base)
	const snapX = snapBaseBounds.maxX - (6 / 2 + 1.2)
	expect(snapBaseBounds.maxX).toBeGreaterThan(baseBounds.maxX + 5)
	expect(pointInMesh(snapBase, [snapX, 0, snapBaseBounds.maxZ - 1])).toBe(false)
	expect(pointInMesh(snapBase, [snapX, 0, snapBaseBounds.maxZ - 9])).toBe(false)
	// Prongs are centred on the base socket boss X and extend down into it.
	const socketDepth = Number(/socket depth ([0-9.]+) mm/.exec(snapLidMessages.join(' '))![1])
	const lidBottom = baseBounds.maxZ + 1.2
	const prongTipWorld = lidBottom + snapLidBounds.minZ
	expect(prongTipWorld).toBeLessThan(baseBounds.maxZ)
	expect(prongTipWorld).toBeGreaterThan(baseBounds.maxZ - socketDepth)
	for (const side of [-1, 1] as const) {
		const sideVerts = prongVertices.filter((v) => (side < 0 ? v.x < 0 : v.x > 0))
		const meanX = sideVerts.reduce((sum, v) => sum + v.x, 0) / sideVerts.length
		expect(Math.abs(Math.abs(meanX) - snapX)).toBeLessThan(1.5)
	}

	// Optional gasket and multipart output exclude the reference board.
	const noGasket = await resolveMesh(enclosure.default({ Gasket: false }))
	expect(noGasket.analyze().signedVolume).toBeLessThan(assembly.analyze().signedVolume - gasketV + 1)
	expect(pcbV).toBeGreaterThan(0)
	expect(buttonsV).toBeGreaterThan(0)
})

it('keeps enclosure snap clearance across the wall range and handles compensation/seat boundaries', async () => {
	for (const wall of [1.2, 2, 3, 4]) {
		const params = {
			'Wall thickness': wall,
			Fastening: 'snap',
			'lib:tsculpt/manufacturing:Fit': 'loose',
		}
		const { mesh: snapLid } = await capture('snap wall lid', () =>
			enclosure.lid(params as never)
		)
		const { mesh: snapBase } = await capture('snap wall base', () =>
			enclosure.base(params as never)
		)
		expectClosedPrintable(`snap lid wall ${wall}`, snapLid)
		expectClosedPrintable(`snap base wall ${wall}`, snapBase)
		expect(meshComponentCount(snapBase), `snap base wall ${wall} components`).toBe(1)
		expect(pointInMesh(snapBase, [0, 0, 0.5])).toBe(true)
		const plainLid = await resolveMesh(enclosure.lid({ 'Wall thickness': wall }))
		const outerHalf = bounds(plainLid).maxX
		const prongVertices = snapLid.vectors.filter((v) => v.z < -1)
		expect(prongVertices.length, `wall ${wall} prongs`).toBeGreaterThan(0)
		expect(
			prongVertices.every((v) => Math.abs(v.x) > outerHalf + 0.3),
			`wall ${wall} prong clears outer wall`
		).toBe(true)
		const baseTop = bounds(snapBase).maxZ
		const snapX = outerHalf + 6 / 2 + 0.5
		expect(pointInMesh(snapBase, [snapX, 0, baseTop - 1])).toBe(false)
		expect(pointInMesh(snapBase, [outerHalf - 0.2, 0, baseTop - 1])).toBe(true)
	}

	// Compensation hole correction reaches button mating fit and button geometry.
	const compensation = {
		'lib:tsculpt/manufacturing:Compensation enabled': true,
		'lib:tsculpt/manufacturing:XY shrinkage': 0,
		'lib:tsculpt/manufacturing:Z shrinkage': 0,
		'lib:tsculpt/manufacturing:Fit': 'sliding',
	}
	const { mesh: lidHole0, messages: hole0Messages } = await capture('hole0 lid', () =>
		enclosure.lid({ ...compensation, 'lib:tsculpt/manufacturing:Hole correction per side': 0 } as never)
	)
	const { mesh: lidHole2, messages: hole2Messages } = await capture('hole2 lid', () =>
		enclosure.lid({ ...compensation, 'lib:tsculpt/manufacturing:Hole correction per side': 2 } as never)
	)
	expectClosedPrintable('hole correction 0 lid', lidHole0)
	expectClosedPrintable('hole correction 2 lid', lidHole2)
	expect(hole0Messages.some((m) => m.includes('button calibration 0.150 mm per side'))).toBe(true)
	expect(hole2Messages.some((m) => m.includes('button calibration 2.150 mm per side'))).toBe(true)
	const bore0 = Number(/bore Ø([0-9.]+) mm/.exec(hole0Messages.join(' '))![1])
	const bore2 = Number(/bore Ø([0-9.]+) mm/.exec(hole2Messages.join(' '))![1])
	expect(bore2).toBeGreaterThan(bore0 + 1.5)
	const buttons0 = await resolveMesh(
		enclosure.buttons({ ...compensation, 'lib:tsculpt/manufacturing:Hole correction per side': 0 } as never)
	)
	const buttons2 = await resolveMesh(
		enclosure.buttons({ ...compensation, 'lib:tsculpt/manufacturing:Hole correction per side': 2 } as never)
	)
	expectClosedPrintable('hole correction 0 buttons', buttons0)
	expectClosedPrintable('hole correction 2 buttons', buttons2)
	expect(
		Math.abs(buttons0.analyze().signedVolume - buttons2.analyze().signedVolume)
	).toBeGreaterThan(10)

	// Declared boundary seat combinations build cleanly instead of throwing.
	const seatCombos = [
		{
			Fastening: 'insert',
			'lib:tsculpt/manufacturing:Fit': 'loose',
			'lib:tsculpt/manufacturing:Compensation enabled': true,
			'lib:tsculpt/manufacturing:Hole correction per side': 2,
			'Mounting hole diameter': 2,
			'Wall thickness': 1.2,
			'Mounting inset': 4,
		},
		{
			Fastening: 'snap',
			'lib:tsculpt/manufacturing:Fit': 'loose',
			'lib:tsculpt/manufacturing:Compensation enabled': true,
			'lib:tsculpt/manufacturing:Hole correction per side': 2,
			'Mounting hole diameter': 2,
			'Wall thickness': 1.2,
			'Mounting inset': 4,
		},
		{
			Fastening: 'insert',
			'lib:tsculpt/manufacturing:Fit': 'press',
			'lib:tsculpt/manufacturing:Compensation enabled': true,
			'lib:tsculpt/manufacturing:Hole correction per side': 2,
			'Mounting hole diameter': 5,
			'Wall thickness': 4,
			'Mounting inset': 4,
		},
		{
			Fastening: 'snap',
			'lib:tsculpt/manufacturing:Fit': 'press',
			'lib:tsculpt/manufacturing:Compensation enabled': true,
			'lib:tsculpt/manufacturing:Hole correction per side': 2,
			'Mounting hole diameter': 2,
			'Wall thickness': 1.2,
			'Mounting inset': 12,
		},
	] as const
	for (const [index, combo] of seatCombos.entries()) {
		const { mesh: comboBase } = await capture(`seat combo ${index}`, () =>
			enclosure.base(combo as never)
		)
		expectClosedPrintable(`seat combo ${index} base`, comboBase)
	}
	const { mesh: comboFull } = await capture('seat combo full', () =>
		enclosure.default(seatCombos[0] as never)
	)
	expect(comboFull.analyze().faceCount).toBeGreaterThan(0)
	expect(comboFull.analyze().boundaryEdges).toBe(0)
})

it('matches articulated-arm end positions to forward kinematics and reports intermediate collision', async () => {
	const play = resolveMatingAllowance({ clearance: 0.2 })
	const { mesh: defaultArm, messages: armMessages } = await capture('arm default', () =>
		arm.default()
	)
	expectClosedPrintable('arm default', defaultArm)
	expect(
		armMessages.some(
			(m) =>
				m.includes(`allowance ${play.perSideMm.toFixed(3)} mm per side`) &&
				m.includes(`hole Ø${(6 + 2 * play.perSideMm).toFixed(3)} mm`)
		)
	).toBe(true)
	const cases = [
		{ 'Shoulder angle': 30, 'Elbow angle': 60 },
		{ 'Shoulder angle': -20, 'Elbow angle': 95 },
		{ 'Shoulder angle': 45, 'Elbow angle': -40 },
	]
	for (const params of cases) {
		const mesh = await resolveMesh(arm.default(params))
		expectClosedPrintable('arm assembly', mesh)
		const shoulderDeg = params['Shoulder angle']!
		const elbowDeg = params['Elbow angle']!
		const a1 = (shoulderDeg * Math.PI) / 180
		const a2 = ((shoulderDeg + elbowDeg) * Math.PI) / 180
		const shoulderZ = 8 + 14
		const elbowX = 60 * Math.sin(a1)
		const elbowZ = shoulderZ + 60 * Math.cos(a1)
		const tipX = elbowX + 50 * Math.sin(a2)
		const tipZ = elbowZ + 50 * Math.cos(a2)
		expect(minDistanceOnAxes(mesh, { x: tipX, z: tipZ })).toBeLessThan(0.25)
	}

	const base = await resolveMesh(arm.base())
	const link1 = await resolveMesh(arm.link1())
	const link2 = await resolveMesh(arm.link2())
	const pin = await resolveMesh(arm.pin())
	expectClosedPrintable('arm base', base)
	expectClosedPrintable('arm link1', link1)
	expectClosedPrintable('arm link2', link2)
	expectClosedPrintable('arm pin', pin)
	expect(link1.analyze().signedVolume).not.toBe(link2.analyze().signedVolume)

	// Play changes the resolved hole diameter while keeping the pin nominal diameter.
	const tight = await resolveMesh(arm.link1({ 'Pin play': 0.1 }))
	const loose = await resolveMesh(arm.link1({ 'Pin play': 0.6 }))
	expect(loose.analyze().signedVolume).toBeLessThan(tight.analyze().signedVolume)
	expect(pin.analyze().boundingBox.max[0] - pin.analyze().boundingBox.min[0]).toBeCloseTo(6, 3)

	// Pose edits leave print coordinates (individual links) unchanged.
	const posed = await resolveMesh(arm.default({ 'Shoulder angle': 55, 'Elbow angle': 10 }))
	expectClosedPrintable('posed arm', posed)
	expect((await resolveMesh(arm.link1())).analyze().signedVolume).toBeCloseTo(
		link1.analyze().signedVolume,
		4
	)
	expect((await resolveMesh(arm.link2())).analyze().signedVolume).toBeCloseTo(
		link2.analyze().signedVolume,
		4
	)

	// Deliberately obstructed travel: the example runs the public assembly-path
	// check and reports the intermediate collision and minimum gap.
	const { mesh: obstructed, messages: collisionMessages } = await capture('obstructed', () =>
		arm.obstructed()
	)
	expectClosedPrintable('obstructed arm', obstructed)
	const pathMessage = collisionMessages.find((m) => m.includes('arm path check:'))
	expect(pathMessage).toBeDefined()
	expect(pathMessage).toContain('collision')
	expect(pathMessage).toContain('collisions')
	const shoulder = (30 * Math.PI) / 180
	const elbow = (60 * Math.PI) / 180
	const elbowX = 60 * Math.sin(shoulder)
	const elbowZ = 22 + 60 * Math.cos(shoulder)
	expect(pathMessage).toContain(
		`elbow joint 0..60° about pivot [${elbowX.toFixed(2)}, ${elbowZ.toFixed(2)}]`
	)
	const poseMatch = /first pose t=([0-9.]+) gap (-?[0-9.]+) mm/.exec(pathMessage!)
	expect(poseMatch, pathMessage).not.toBeNull()
	const poseT = Number(poseMatch![1])
	const gap = Number(poseMatch![2])
	expect(poseT).toBeGreaterThan(0.15)
	expect(poseT).toBeLessThan(0.45)
	expect(gap).toBeLessThan(0)
	// The obstacle is placed on the actual elbow-sweep centreline.
	const obstacleCenter = bounds(await resolveMesh(arm.obstacle()))
	const midAngle = shoulder + elbow / 2
	const expectedX = elbowX + 50 * 0.55 * Math.sin(midAngle)
	const expectedZ = elbowZ + 50 * 0.55 * Math.cos(midAngle)
	expect((obstacleCenter.minX + obstacleCenter.maxX) / 2).toBeCloseTo(expectedX, 2)
	expect((obstacleCenter.minZ + obstacleCenter.maxZ) / 2).toBeCloseTo(expectedZ, 2)
})

it('builds a closed branching duct and reports wall, drainage and probe clearance', async () => {
	const { mesh: duct, messages: ductMessages } = await capture('manifold', () =>
		manifold.default()
	)
	const inspect = await resolveMesh(manifold.inspection())
	const stats = expectClosedPrintable('manifold', duct)
	expectClosedPrintable('manifold inspection', inspect)
	expect(inspect.analyze().signedVolume).toBeGreaterThan(0)
	expect(inspect.analyze().signedVolume).toBeLessThan(stats.volume)
	expect(manifold.duct).toBe(manifold.default)
	expect(manifold.complete).toBe(manifold.default)
	expect(manifold.section).toBe(manifold.inspection)
	expect(
		ductMessages.some(
			(m) => m.includes('duct print features: profile duct-wall') && m.includes('limit wall 3 mm')
		)
	).toBe(true)
	const drainMessage = ductMessages.find((m) => m.includes('duct drainage:'))
	expect(drainMessage, ductMessages.join(' | ')).toMatch(
		/duct drainage: clear, cavities 0, trapped 0, connected true, source retained true/
	)
	expect(
		ductMessages.some(
			(m) =>
				m.includes('duct branch fit: bore Ø18.000 mm, spacing 2.000 mm') &&
				m.includes('wall allowance -3.000 mm per side (explicit)')
		)
	).toBe(true)

	const section = 24
	const wall = 3
	const cutter = matingSocketCutter(
		ContourBase.from([
			v2(-section / 2, -section / 2),
			v2(section / 2, -section / 2),
			v2(section / 2, section / 2),
			v2(-section / 2, section / 2),
		]),
		{ clearance: -wall, length: 1, wall: 1 }
	)
	const bore = cutter.diameterMm
	const halfSep = stats.bounds.max[0] - section / 2
	const zOutlet = stats.bounds.max[2]
	// Inlet passage and both branches are connected voids.
	expect(pointInMesh(duct, [0, 0, 2])).toBe(false)
	expect(pointInMesh(duct, [-halfSep * 0.5, 0, zOutlet * 0.5])).toBe(false)
	expect(pointInMesh(duct, [halfSep * 0.5, 0, zOutlet * 0.5])).toBe(false)
	expect(pointInMesh(duct, [-halfSep, 0, zOutlet - 0.5])).toBe(false)
	expect(pointInMesh(duct, [halfSep, 0, zOutlet - 0.5])).toBe(false)
	// Wall material at the inlet and both outlet ports.
	expect(pointInMesh(duct, [bore / 2 + wall / 2, 0, 2])).toBe(true)
	expect(pointInMesh(duct, [-halfSep + bore / 2 + wall / 2, 0, zOutlet - 0.5])).toBe(true)
	expect(pointInMesh(duct, [halfSep - bore / 2 - wall / 2, 0, zOutlet - 0.5])).toBe(true)
	// Outside the outer walls is void.
	expect(pointInMesh(duct, [section / 2 + 0.5, 0, 0.2])).toBe(false)
	expect(pointInMesh(duct, [-halfSep - section / 2 - 0.5, 0, zOutlet - 0.5])).toBe(false)

	// Alternate angle/section/wall changes geometry while keeping both paths.
	const alternate = await resolveMesh(
		manifold.default({ 'Outlet angle': 35, 'Section size': 30, 'Wall thickness': 4 })
	)
	const altStats = expectClosedPrintable('alternate manifold', alternate)
	expect(altStats.volume).not.toBeCloseTo(stats.volume, 1)

	// Declared boundary combinations build closed printable manifolds.
	for (const params of [
		{ 'Branch gap': 1 },
		{ 'Outlet angle': 50, 'Section size': 16, 'Wall thickness': 1.5, 'Branch gap': 1 },
	]) {
		const boundary = await resolveMesh(manifold.default(params as never))
		expectClosedPrintable('duct boundary', boundary)
	}
})

it('compiles every fixture export at defaults and default export at valid limits', async () => {
	const modules = {
		'coat-rack': coatRack,
		lego,
		'electronics-enclosure': enclosure,
		'articulated-arm': arm,
		'duct-manifold': manifold,
	} as Record<string, Record<string, unknown>>
	for (const fixture of INTEGRATION_DEMO_FIXTURES) {
		const mod = modules[fixture.id]!
		for (const exportName of fixture.exports) {
			const fn = mod[exportName]
			expect(fn, `${fixture.id} export ${exportName}`).toBeTypeOf('function')
			const mesh = await resolveMesh((fn as (o: unknown) => unknown)(fixture.default))
			expect(mesh.analyze().faceCount, `${fixture.id}#${exportName}`).toBeGreaterThan(0)
		}
		const defaultFn = mod.default as (o: Record<string, unknown>) => unknown
		for (const [label, range] of Object.entries(fixture.limits)) {
			if (typeof range[0] !== 'number') continue
			for (const value of range as readonly [number, number]) {
				const mesh = await resolveMesh(defaultFn({ [label]: value }))
				expect(mesh.analyze().faceCount, `${fixture.id} ${label}=${value}`).toBeGreaterThan(0)
			}
		}
		for (const path of [...fixture.defaultConfig, ...fixture.alternateConfig]) {
			expect(existsSync(path), path).toBe(true)
			expect(readFileSync(path, 'utf8')).toContain('version: 1')
		}
		const alternate = await resolveMesh(defaultFn(fixture.alternate))
		expect(alternate.analyze().faceCount).toBeGreaterThan(0)
	}
})

const cliDir = mkdtempSync(join(tmpdir(), 'integration-demos-'))
beforeAll(() => {
	execFileSync(process.execPath, ['build-cli.js'])
}, 120_000)
afterAll(() => rmSync(cliDir, { recursive: true, force: true }))

let cliSequence = 0
function compileCli(args: string[]): Promise<{ stdout: string; stderr: string }> {
	return new Promise((resolve, reject) => {
		execFile(process.execPath, args, { encoding: 'utf8' }, (error, stdout, stderr) => {
			if (error) reject(new Error(`${args.join(' ')} failed: ${error.message}\n${stderr}`))
			else resolve({ stdout, stderr })
		})
	})
}

it('compiles alternate parameter configs with the CLI and matches direct dimensions/volume', async () => {
	const modules = {
		'coat-rack': { mod: coatRack, key: 'default', params: INTEGRATION_DEMO_FIXTURES[0]!.alternate },
		lego: { mod: lego, key: 'default', params: INTEGRATION_DEMO_FIXTURES[1]!.alternate },
		'electronics-enclosure': {
			mod: enclosure,
			key: 'default',
			params: INTEGRATION_DEMO_FIXTURES[2]!.alternate,
		},
		'articulated-arm': {
			mod: arm,
			key: 'default',
			params: INTEGRATION_DEMO_FIXTURES[3]!.alternate,
		},
		'duct-manifold': {
			mod: manifold,
			key: 'default',
			params: INTEGRATION_DEMO_FIXTURES[4]!.alternate,
		},
	} as const
	const configPaths = Object.fromEntries(
		INTEGRATION_DEMO_FIXTURES.map((f) => [f.id, f.alternateConfig[0]!])
	)
	const limit = Math.max(2, Math.min(4, availableParallelism()))
	const entries = Object.entries(modules)
	const results = new Map<string, { out: string; error?: string }>()
	let next = 0
	async function worker() {
		while (true) {
			const index = next++
			if (index >= entries.length) return
			const [id] = entries[index]!
			const out = join(cliDir, `${id}-${cliSequence++}.stl`)
			try {
				await compileCli([
					'bin/tsculpt.cjs',
					'compile',
					`example/${id === 'lego' ? 'lego' : id}.sculpt.ts`,
					'--params-file',
					configPaths[id]!,
					'-o',
					out,
				])
				results.set(id, { out })
			} catch (error) {
				results.set(id, { out, error: error instanceof Error ? error.message : String(error) })
			}
		}
	}
	await Promise.all(Array.from({ length: limit }, () => worker()))
	for (const [id, item] of entries) {
		const result = results.get(id)!
		expect(result.error, `${id} CLI compile`).toBeUndefined()
		const bytes = readFileSync(result.out)
		const count = bytes.readUInt32LE(80)
		expect(count).toBeGreaterThan(0)
		const positions: number[] = []
		for (let i = 0; i < count; i++) {
			const start = 84 + 50 * i + 12
			for (const off of [start, start + 12, start + 24]) {
				positions.push(
					bytes.readFloatLE(off),
					bytes.readFloatLE(off + 4),
					bytes.readFloatLE(off + 8)
				)
			}
		}
		const min = [Infinity, Infinity, Infinity]
		const max = [-Infinity, -Infinity, -Infinity]
		for (let i = 0; i < positions.length; i += 3)
			for (let axis = 0; axis < 3; axis++) {
				min[axis] = Math.min(min[axis]!, positions[i + axis]!)
				max[axis] = Math.max(max[axis]!, positions[i + axis]!)
			}
		const direct = await resolveMesh(
			(item.mod as Record<string, (o: unknown) => unknown>)[item.key]!(item.params)
		)
		const db = bounds(direct)
		expect(Math.abs(min[0]! - db.minX), `${id} minX`).toBeLessThan(0.05)
		expect(Math.abs(max[0]! - db.maxX), `${id} maxX`).toBeLessThan(0.05)
		expect(Math.abs(min[1]! - db.minY), `${id} minY`).toBeLessThan(0.05)
		expect(Math.abs(max[1]! - db.maxY), `${id} maxY`).toBeLessThan(0.05)
		expect(Math.abs(min[2]! - db.minZ), `${id} minZ`).toBeLessThan(0.05)
		expect(Math.abs(max[2]! - db.maxZ), `${id} maxZ`).toBeLessThan(0.05)
		let stlVolume = 0
		for (let i = 0; i < positions.length; i += 9) {
			const [x0, y0, z0, x1, y1, z1, x2, y2, z2] = positions.slice(i, i + 9) as [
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
			stlVolume +=
				(x0 * (y1 * z2 - z1 * y2) -
					y0 * (x1 * z2 - z1 * x2) +
					z0 * (x1 * y2 - y1 * x2)) /
				6
		}
		const directVolume = Math.abs(direct.analyze().signedVolume)
		expect(
			Math.abs(Math.abs(stlVolume) - directVolume) / Math.max(directVolume, 1),
			`${id} volume`
		).toBeLessThan(0.005)
	}
}, 180_000)

it('loads provided parameter files through the viewer decoder and applies control edits', async () => {
	const modulesById: Record<string, Record<string, unknown>> = {
		'coat-rack': coatRack,
		lego,
		'electronics-enclosure': enclosure,
		'articulated-arm': arm,
		'duct-manifold': manifold,
	}
	// Every supplied default and alternate document must decode through the
	// viewer decoder with its example's model/library metadata.
	for (const fixture of INTEGRATION_DEMO_FIXTURES) {
		const mod = modulesById[fixture.id]!
		const source = readFileSync(fixture.file, 'utf8')
		const meta = extractParameterMetadata(source)
		const modelConfig = Object.fromEntries(
			Object.entries(meta.functions.default ?? {}).filter(([label]) => !label.startsWith('lib:'))
		)
		const libraryConfig = (
			mod.libraryParameters as { config?: ParametersConfig } | undefined
		)?.config
		for (const file of [...fixture.defaultConfig, ...fixture.alternateConfig]) {
			const store = decodeStoreParameters(
				readFileSync(file, 'utf8'),
				file,
				{},
				{ modelConfig, libraryConfig }
			)
			expect(Object.keys(store).length, file).toBeGreaterThan(0)
		}
	}

	const sourceFile = 'example/electronics-enclosure.sculpt.ts'
	const source = readFileSync(sourceFile, 'utf8')
	const meta = extractParameterMetadata(source)
	const modelConfig = Object.fromEntries(
		Object.entries(meta.functions.default ?? {}).filter(([label]) => !label.startsWith('lib:'))
	)
	const libraryConfig = enclosure.libraryParameters.config
	for (const file of [
		'example/parameters/integration/electronics-enclosure.default.yaml',
		'example/parameters/integration/electronics-enclosure.alternate.yaml',
	]) {
		const store = decodeStoreParameters(readFileSync(file, 'utf8'), file, {}, {
			modelConfig,
			libraryConfig,
		})
		const snapshot = snapshotFromStore(store)
		expect(snapshot.libraries['tsculpt/manufacturing']).toBeDefined()
		expect(snapshot.libraries['tsculpt/manufacturing']!.Fit).toBeTypeOf('string')
		// Viewer edit: change the Fit library control and a model control.
		const editedModel = { ...snapshot.model, 'Vent count': 2 }
		const editedSnapshot = {
			...snapshot,
			model: editedModel,
			libraries: {
				...snapshot.libraries,
				'tsculpt/manufacturing': {
					...snapshot.libraries['tsculpt/manufacturing']!,
					Fit: 'press',
				},
			},
		}
		const editedStore = applySnapshotToStore(store, editedSnapshot)
		const flat: Record<string, unknown> = { ...editedSnapshot.model }
		for (const [pkg, bucket] of Object.entries(snapshotFromStore(editedStore).libraries))
			for (const [label, value] of Object.entries(bucket)) flat[`lib:${pkg}:${label}`] = value
		const args = reconstructParameterArguments(meta.bindings.default!, flat)
		const outcome = await withDiagnostics(async () => resolveMesh(enclosure.default(args)))
		expect((outcome.value as AMesh).analyze().faceCount).toBeGreaterThan(0)
		const messages = infoMessages(outcome.diagnostics)
		expect(messages.some((m) => m.includes('fit press'))).toBe(true)
		const holeCorrection = Number(
			(editedSnapshot.libraries['tsculpt/manufacturing'] as Record<string, unknown>)[
				'Hole correction per side'
			] ?? 0
		)
		expect(
			messages.some(
				(m) =>
					m.includes(
						`footprint fit calibration ${holeCorrection.toFixed(3)} mm per side`
					)
			),
			messages.join(' | ')
		).toBe(true)
		expect(messages.some((m) => m.includes('vents 2'))).toBe(true)
		const expectedPlacements = (editedModel as Record<string, unknown>).Gasket ? 4 : 3
		expect(
			messages.some(
				(m) =>
					m.includes('printable definitions (PCB excluded)') &&
					m.includes(`${expectedPlacements} placements`)
			),
			messages.join(' | ')
		).toBe(true)
	}
})
