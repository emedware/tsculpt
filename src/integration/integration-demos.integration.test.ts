import { execFile, execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { availableParallelism, tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import * as arm from '../../example/articulated-arm.sculpt'
import * as coatRack from '../../example/coat-rack.sculpt'
import * as manifold from '../../example/duct-manifold.sculpt'
import * as enclosure from '../../example/electronics-enclosure.sculpt'
import { calibrationRecords as fixtureCalibrations } from '../../example/integration-calibrations.mjs'
import * as lego from '../../example/lego.sculpt'
import { unpackMesh } from '../client/lib/pack'
import {
	applySnapshotToStore,
	decodeStoreParameters,
	snapshotFromStore,
} from '../client/lib/parameter-files'
import { splitDispatchParameters } from '../client/lib/preview-controller'
import {
	type AMesh,
	ContourBase,
	analyzePrintFeatures,
	correctedHoleSizeMm,
	drainCavities,
	exportMultipart,
	matingProfiles,
	readMultipart3mf,
	resolveMatingAllowance,
	v2,
	v3,
	withDiagnostics,
	withPrintingEvaluation,
} from '../core'
import type { GenerationParameters } from '../core'
import { defaultGlobals } from '../core/globals'
import {
	type ParametersConfig,
	flattenModelValues,
	reconstructParameterArguments,
} from '../core/types/parameters'
import { extractParameterMetadata } from '../vite/paramMetadata'
import { bounds } from './helpers'
import { INTEGRATION_DEMO_FIXTURES } from './integration-demo-fixtures'
import { standardBrickParameters } from './standard-brick-fixture'

vi.mock('virtual:sculpt-modules', () => ({
	modules: {
		'/coat-rack.sculpt.ts': async () => await import('../../example/coat-rack.sculpt'),
		'/lego.sculpt.ts': async () => await import('../../example/lego.sculpt'),
		'/electronics-enclosure.sculpt.ts': async () =>
			await import('../../example/electronics-enclosure.sculpt'),
		'/articulated-arm.sculpt.ts': async () => await import('../../example/articulated-arm.sculpt'),
		'/duct-manifold.sculpt.ts': async () => await import('../../example/duct-manifold.sculpt'),
	},
}))

function infoMessages(diagnostics: readonly { severity: string; message: string }[]) {
	return diagnostics.filter((d) => d.severity === 'info').map((d) => d.message)
}

function infoDetails(
	diagnostics: readonly {
		severity: string
		source?: string
		details?: Record<string, unknown>
	}[]
) {
	return diagnostics
		.filter((d) => d.severity === 'info' && d.details)
		.map((d) => d.details as Record<string, unknown>)
}

function detailFor<T = Record<string, unknown>>(
	details: readonly Record<string, unknown>[],
	check: string,
	label?: string
): T {
	const found = details.find(
		(detail) => detail.check === check && (label === undefined || detail.label === label)
	)
	if (!found) throw new Error(`missing diagnostic detail ${check}${label ? `:${label}` : ''}`)
	return found as T
}

const MANUFACTURING_LIBRARY = {
	Printer: 'generic-fdm-220',
	Material: 'pla',
	Fit: 'sliding',
	'Input allowance mode': 'automatic',
	'Input allowance per side': 0,
	Orientation: 'vertical',
	'Feature class': 'bore',
	'Compensation enabled': false,
	'XY shrinkage': 0.003,
	'Z shrinkage': 0.002,
	'Hole correction per side': 0,
	'First-layer relief': 0,
	'Minimum wall': 0.8,
	'Minimum feature size': 0.4,
}

function printingValues(overrides: Record<string, unknown> = {}) {
	const values: Record<string, unknown> = {}
	for (const [label, value] of Object.entries({ ...MANUFACTURING_LIBRARY, ...overrides })) {
		values[label.startsWith('lib:') ? label : `lib:tsculpt/manufacturing:${label}`] = value
	}
	return values
}

function withFixturePrinting<T>(fn: () => T | Promise<T>, overrides: Record<string, unknown> = {}) {
	return withPrintingEvaluation(
		{ values: printingValues(overrides), calibrationRecords: fixtureCalibrations },
		fn
	)
}

async function capture(_name: string, fn: () => unknown, overrides: Record<string, unknown> = {}) {
	const outcome = await withDiagnostics(async () =>
		withFixturePrinting(async () => resolveMesh(fn()), overrides)
	)
	return {
		mesh: outcome.value as AMesh,
		messages: infoMessages(outcome.diagnostics),
		details: infoDetails(outcome.diagnostics),
	}
}

async function runWithPrinting(fn: () => unknown, overrides: Record<string, unknown> = {}) {
	return withFixturePrinting(() => resolveMesh(fn()), overrides)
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
	for (const v of mesh.vectors) best = Math.min(best, Math.hypot(v.x - point.x, v.z - point.z))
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
	const hub = await runWithPrinting(() => coatRack.hub({ rodDiameter: 19 } as never))
	expectClosedPrintable('coat-rack hub', hub)
	const profileFor = (diameter: number) =>
		ContourBase.from(
			Array.from({ length: 64 }, (_, i) => {
				const a = (2 * Math.PI * i) / 64
				return v2((diameter / 2) * Math.cos(a), (diameter / 2) * Math.sin(a))
			})
		)
	const hubFit = await withFixturePrinting(() => matingProfiles(profileFor(19)).report)
	expect(hubFit.allowanceSource).toBe('calibration')
	expect(hubFit.requestedClearancePerSideMm).toBeCloseTo(0.15, 6)
	expect(hubFit.nominalBoreDiameterMm).toBeCloseTo(19.3, 6)
	// Hub central printed bore ring is at rodRadius + resolved per-side allowance.
	expect(hubRingCount(hub, 9.5 + 0.15)).toBeGreaterThanOrEqual(48)

	const fitCases = [
		[
			'clearance',
			{
				Fit: 'sliding',
				'Input allowance mode': 'explicit',
				'Input allowance per side': 0.8,
			},
			'explicit',
			0.8,
			20.6,
		],
		['loose', { Fit: 'loose' }, 'calibration', 0.3, 19.6],
		['snug', { Fit: 'snug' }, 'calibration', 0.05, 19.1],
		['press', { Fit: 'press' }, 'calibration', 0, 19.0],
	] as const
	for (const [label, overrides, source, perSide, socketDiameter] of fitCases) {
		const mesh = await runWithPrinting(() => coatRack.hub({ rodDiameter: 19 } as never), overrides)
		expectClosedPrintable(`coat-rack ${label}`, mesh)
		const fit = await withFixturePrinting(() => matingProfiles(profileFor(19)).report, overrides)
		expect(fit.allowanceSource).toBe(source)
		expect(fit.requestedClearancePerSideMm).toBeCloseTo(perSide, 6)
		expect(fit.nominalBoreDiameterMm).toBeCloseTo(socketDiameter, 6)
		expect(hubRingCount(mesh, 9.5 + perSide)).toBeGreaterThanOrEqual(48)
		for (const [partLabel, fn] of [
			['foot', () => coatRack.foot({ rodDiameter: 19 } as never)],
			['centerHooks', () => coatRack.centerHooks({ rodDiameter: 19 } as never)],
			['sideHooks', () => coatRack.sideHooks({ rodDiameter: 19 } as never)],
		] as const) {
			const partMesh = await runWithPrinting(fn, overrides)
			expectClosedPrintable(`coat-rack ${label} part`, partMesh)
			if (partLabel === 'centerHooks')
				expect(hubRingCount(partMesh, 9.5 + perSide)).toBeGreaterThanOrEqual(32)
		}
	}
	const loose = await runWithPrinting(() => coatRack.hub({ rodDiameter: 19 } as never), {
		Fit: 'loose',
	})
	const press = await runWithPrinting(() => coatRack.hub({ rodDiameter: 19 } as never), {
		Fit: 'press',
	})
	expect(loose.analyze().signedVolume).toBeLessThan(press.analyze().signedVolume)

	// Show rods remains hub-only, and range edges stay valid on every export.
	const hubOn = await runWithPrinting(() =>
		coatRack.hub({ rodDiameter: 19, showRods: true } as never)
	)
	expectClosedPrintable('coat-rack rods', hubOn)
	expect(hubOn.analyze().signedVolume).toBeGreaterThan(hub.analyze().signedVolume)
	for (const fn of [coatRack.hub, coatRack.foot, coatRack.centerHooks, coatRack.sideHooks])
		for (const diameter of [10, 30]) {
			const mesh = await runWithPrinting(() => fn({ rodDiameter: diameter } as never))
			expectClosedPrintable(`coat-rack Ø${diameter}`, mesh)
			expect(Math.abs(mesh.analyze().signedVolume)).toBeGreaterThan(0)
		}
})

it('exposes the hub as one export, mounts the rack by default and lays out its printable pieces', async () => {
	const hub = await runWithPrinting(() => coatRack.hub({ rodDiameter: 18 } as never))
	const mounted = await runWithPrinting(() => coatRack.default({ rodDiameter: 18 } as never))
	const hubStats = expectClosedPrintable('coat-rack hub export', hub)
	const mountedStats = expectClosedPrintable('mounted coat-rack default', mounted)
	expect(mountedStats.faces).toBeGreaterThan(hubStats.faces)
	expect(mountedStats.bounds.max[2]).toBeGreaterThan(hubStats.bounds.max[2] + 60)
	expect(mountedStats.bounds.min[2]).toBeCloseTo(hubStats.bounds.min[2], 3)
	const scene = await withFixturePrinting(() => coatRack.multipart({ rodDiameter: 18 } as never))
	const exported = exportMultipart({ ...scene, format: 'both' })
	expect(exported.manifest.definitions.map((part) => part.id).sort()).toEqual([
		'centerHooks',
		'foot',
		'hub',
		'sideHooks',
	])
	expect(exported.manifest.placements).toHaveLength(7)
	expect(exported.manifest.placements.some((placement) => placement.partId === 'rod')).toBe(false)
	expect(exported.manifest.placements.map((placement) => placement.id)).toEqual([
		'hub',
		'center-hooks',
		'side-hooks-1',
		'side-hooks-2',
		'foot-1',
		'foot-2',
		'foot-3',
	])
	const readback = readMultipart3mf(exported.package!)
	expect(readback.units).toBe('millimeter')
})

it('reports LEGO wall, stud and tube features through print-feature analysis and seats the plate', async () => {
	const brick = await runWithPrinting(() => lego.brickStandard())
	const plate = await runWithPrinting(() => lego.plate())
	const brickStats = expectClosedPrintable('brick', brick)
	const plateStats = expectClosedPrintable('plate', plate)
	expect(brickStats.bounds.max[2]).toBeCloseTo(11.4, 4)
	expect(plateStats.bounds.max[2]).toBeCloseTo(5.0, 4)
	expect(brickStats.volume).toBeGreaterThan(plateStats.volume)
	const brickFeature = analyzePrintFeatures(brick, { profile: 'fdm', diagnostics: 'silent' })
	expect(brickFeature.profileName).toBe('fdm')
	expect(brickFeature.profile.minWallMm).toBeCloseTo(0.8, 6)
	expect(brickFeature.profile.minPinMm).toBeCloseTo(0.8, 6)
	const plateFeature = analyzePrintFeatures(plate, { profile: 'fdm', diagnostics: 'silent' })
	expect(plateFeature.profileName).toBe('fdm')

	// Select SLA once in the saved alternate configuration, then drive both the
	// sculpt evaluation and the host print-feature report from that selection.
	const slaConfig = 'example/parameters/integration/lego.alternate.yaml'
	const legoMeta = extractParameterMetadata(readFileSync('example/lego.sculpt.ts', 'utf8'))
	const legoModelConfig = Object.fromEntries(
		Object.entries(legoMeta.functions.default ?? {}).filter(([label]) => !label.startsWith('lib:'))
	)
	const slaStore = decodeStoreParameters(
		readFileSync(slaConfig, 'utf8'),
		slaConfig,
		{},
		{ modelConfig: legoModelConfig, libraryConfig: {} }
	)
	const slaSnapshot = snapshotFromStore(slaStore)
	const selectedProfile = String(slaSnapshot.model['Process profile'])
	expect(selectedProfile).toBe('sla')
	const slaArgs = reconstructParameterArguments(legoMeta.bindings.default ?? [], slaSnapshot.model)
	const slaBrick = await runWithPrinting(() => lego.default(slaArgs as never))
	expectClosedPrintable('sla brick', slaBrick)
	const slaFeature = analyzePrintFeatures(slaBrick, {
		profile: selectedProfile,
		diagnostics: 'silent',
	})
	expect(slaFeature.profileName).toBe('sla')
	expect(slaFeature.profile.minWallMm).toBeCloseTo(0.3, 6)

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

	const { mesh: assembly, details: assemblyDetails } = await capture('assembly', () =>
		lego.assembly()
	)
	const assemblyStats = expectClosedPrintable('stacked preview', assembly)
	expect(assemblyStats.bounds.max[2]).toBeCloseTo(14.6, 2)
	expect(assemblyStats.volume).toBeCloseTo(brickStats.volume + plateStats.volume, 2)
	const seating = detailFor<{
		profile: string
		seatedHeightMm: number
		overlapVolumeMm3: number
	}>(assemblyDetails, 'lego-seating', 'lego-assembly')
	expect(seating.seatedHeightMm).toBeCloseTo(9.6, 6)
	expect(seating.overlapVolumeMm3).toBeCloseTo(0, 2)
	expect(seating.profile).toBe('fdm')
	// The Process profile control is live on the assembly preview too.
	const { details: slaAssemblyDetails } = await capture('sla assembly', () =>
		lego.assembly({ 'Process profile': 'sla' })
	)
	const slaSeating = detailFor<{ profile: string }>(
		slaAssemblyDetails,
		'lego-seating',
		'lego-assembly'
	)
	expect(slaSeating.profile).toBe('sla')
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

it('keeps the five integrated sculpt sources on composed public values', () => {
	for (const file of [
		'coat-rack.sculpt.ts',
		'lego.sculpt.ts',
		'electronics-enclosure.sculpt.ts',
		'articulated-arm.sculpt.ts',
		'duct-manifold.sculpt.ts',
	]) {
		const source = readFileSync(new URL(`../../example/${file}`, import.meta.url), 'utf8')
		expect(source, file).not.toMatch(/\.compute\(\)/)
		expect(source, file).not.toMatch(/as\s+AMesh/)
		expect(source, file).not.toContain('as unknown as AMesh')
		expect(source, file).not.toContain('preservingTopology')
		expect(source, file).not.toContain('holesMesh')
		expect(source, file).not.toContain('MeshBase')
		expect(source, file).not.toContain('createDerivedComputation')
		expect(source, file).not.toContain('computedRegistry')
		expect(source, file).not.toMatch(/info`/)
		expect(source, file).not.toContain('exportMultipart')
		expect(source, file).not.toContain('readMultipart3mf')
		expect(source, file).not.toContain('analyzePrintFeatures')
		expect(source, file).not.toContain('drainCavities')
		expect(source, file).not.toMatch(/\.report\.nominal/)
		expect(source, file).not.toMatch(/length:\s*1,\s*wall:\s*1/)
	}
})

it('keeps enclosure parts aligned and reports manufacturing workflows across fastening variants', async () => {
	const assembly = await runWithPrinting(() => enclosure.default())
	const base = await runWithPrinting(() => enclosure.base())
	const lid = await runWithPrinting(() => enclosure.lid())
	const pcb = await runWithPrinting(() => enclosure.pcb())
	const buttons = await runWithPrinting(() => enclosure.buttons())
	const gasket = await runWithPrinting(() => enclosure.gasket())
	const exploded = await runWithPrinting(() => enclosure.exploded())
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
	const lidFeature = analyzePrintFeatures(lid, {
		profile: { name: 'manufacturing-descriptor' },
		diagnostics: 'silent',
	})
	expect(lidFeature.profileName).toBe('manufacturing-descriptor')
	expect(lidFeature.profile.minWallMm).toBeCloseTo(0.8, 6)
	expect(lidFeature.profile.minEngraveMm).toBeCloseTo(0.4, 6)
	const rectangleProfile = (length: number, width: number) =>
		ContourBase.from([
			v2(-length / 2, -width / 2),
			v2(length / 2, -width / 2),
			v2(length / 2, width / 2),
			v2(-length / 2, width / 2),
		])
	const circleProfile = (diameter: number, segments = 32) =>
		ContourBase.from(
			Array.from({ length: segments }, (_, i) => {
				const a = (2 * Math.PI * i) / segments
				return v2((diameter / 2) * Math.cos(a), (diameter / 2) * Math.sin(a))
			})
		)
	const baseFit = await withFixturePrinting(() => matingProfiles(rectangleProfile(60, 40)).report)
	expect(baseFit.allowanceSource).toBe('calibration')
	expect(baseFit.requestedClearancePerSideMm).toBeCloseTo(0.15, 6)
	const lidFit = await withFixturePrinting(
		() => matingProfiles(circleProfile(8), { femaleShare: 0.5 }).report
	)
	expect(lidFit.allowanceSource).toBe('calibration')
	expect(lidFit.requestedClearancePerSideMm).toBeCloseTo(0.15, 6)
	// Multipart export is exercised by the host/integration test, not preview.
	const multipartScene = await withFixturePrinting(() => enclosure.multipart())
	const exported = exportMultipart({ ...multipartScene, format: 'both' })
	const readback = readMultipart3mf(exported.package!)
	expect(exported.manifest.definitions.map((definition) => definition.id)).toEqual([
		'base',
		'gasket',
		'lid',
		'buttons',
	])
	expect(exported.manifest.placements.map((placement) => placement.partId)).toEqual([
		'base',
		'gasket',
		'lid',
		'buttons',
	])
	expect(readback.units).toBe('millimeter')
	expect(readback.entries.length).toBe(4)
	expect(exported.partFiles.length).toBe(4)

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
	expect(ex.minX).toBeCloseTo(as.minX, 3)
	expect(ex.maxX).toBeCloseTo(as.maxX, 3)
	expect(ex.minY).toBeCloseTo(as.minY, 3)
	expect(ex.maxY).toBeCloseTo(as.maxY, 3)
	expect(ex.minZ).toBeCloseTo(as.minZ, 3)
	// The exploded pose moves the preview while multipart print coordinates
	// stay at their printable definitions.
	const explodedMultipart = await withFixturePrinting(() => enclosure.multipart({ Exploded: 50 }))
	expect(explodedMultipart.placements).toHaveLength(4)
	expect(explodedMultipart.placements.map((p) => JSON.stringify(p.printTransform))).toEqual(
		multipartScene.placements.map((p) => JSON.stringify(p.printTransform))
	)
	for (let i = 0; i < multipartScene.parts.length; i++) {
		const unposed = bounds(multipartScene.parts[i]!.mesh)
		const posed = bounds(explodedMultipart.parts[i]!.mesh)
		expect(posed.minX).toBeCloseTo(unposed.minX, 4)
		expect(posed.maxX).toBeCloseTo(unposed.maxX, 4)
		expect(posed.minY).toBeCloseTo(unposed.minY, 4)
		expect(posed.maxY).toBeCloseTo(unposed.maxY, 4)
		expect(posed.minZ).toBeCloseTo(unposed.minZ, 4)
		expect(posed.maxZ).toBeCloseTo(unposed.maxZ, 4)
	}
	expect((await runWithPrinting(() => enclosure.base())).analyze().signedVolume).toBeCloseTo(
		baseV,
		4
	)
	expect((await runWithPrinting(() => enclosure.lid())).analyze().signedVolume).toBeCloseTo(lidV, 4)

	// Fit selection and explicit allowance resolve through the shared printing context.
	const looseLid = await runWithPrinting(() => enclosure.lid(), { Fit: 'loose' })
	const snugLid = await runWithPrinting(() => enclosure.lid(), { Fit: 'snug' })
	const pressLid = await runWithPrinting(() => enclosure.lid(), { Fit: 'press' })
	// Footprint clearance and reported bore allowance both grow with the fit.
	const looseBounds = bounds(looseLid)
	const snugBounds = bounds(snugLid)
	const pressBounds = bounds(pressLid)
	expect(looseBounds.maxX - looseBounds.minX).toBeGreaterThan(snugBounds.maxX - snugBounds.minX)
	expect(snugBounds.maxX - snugBounds.minX).toBeGreaterThan(pressBounds.maxX - pressBounds.minX)
	const explicitAllowance = {
		'Input allowance mode': 'explicit',
		'Input allowance per side': 0.6,
	}
	const customLid = await runWithPrinting(() => enclosure.lid(), explicitAllowance)
	expectClosedPrintable('explicit allowance lid', customLid)
	const customBounds = bounds(customLid)
	expect(customBounds.maxX - customBounds.minX).toBeGreaterThan(bounds(lid).maxX - bounds(lid).minX)
	const customFit = await withFixturePrinting(
		() => matingProfiles(circleProfile(8), { femaleShare: 0.5 }).report,
		explicitAllowance
	)
	expect(customFit.allowanceSource).toBe('explicit')
	expect(customFit.requestedClearancePerSideMm).toBeCloseTo(0.6, 6)

	// Compensation comes from the manufacturing descriptor.
	const compensatedLid = await runWithPrinting(() => enclosure.lid(), {
		'Compensation enabled': true,
	})
	expectClosedPrintable('compensated lid', compensatedLid)
	expect(bounds(compensatedLid).maxX - bounds(compensatedLid).minX).toBeGreaterThan(
		bounds(lid).maxX - bounds(lid).minX
	)

	// Printer/material/orientation/feature-class descriptor controls are wired
	// into the shared selection and calibration context.
	const contextOverrides = {
		Printer: 'bambu-a1',
		Material: 'petg',
		Orientation: 'horizontal',
		'Feature class': 'slot',
	}
	const contextLid = await runWithPrinting(() => enclosure.lid(), contextOverrides)
	expectClosedPrintable('descriptor-context lid', contextLid)
	const contextFit = await withFixturePrinting(
		() => matingProfiles(circleProfile(8), { femaleShare: 0.5 }).report,
		contextOverrides
	)
	expect(contextFit.allowanceSource).toBe('none')
	expect(contextFit.requestedClearancePerSideMm).toBe(0)
	expect(contextFit.allowanceDiagnostic).toContain('missing calibration for sliding fit')

	// Ventilation and engraving remain part of the same lid geometry.
	const fewerVents = await runWithPrinting(() => enclosure.lid({ ventCount: 2 }))
	const deeperEngrave = await runWithPrinting(() => enclosure.lid({ engraveDepth: 0.6 }))
	expect(fewerVents.analyze().signedVolume).toBeGreaterThan(lidV)
	expect(deeperEngrave.analyze().signedVolume).toBeLessThan(lidV)

	// Snap variant keeps all features and adds print-joint prongs/sockets.
	const snapBase = await runWithPrinting(() => enclosure.base({ fastening: 'snap' }))
	const snapLid = await runWithPrinting(() => enclosure.lid({ fastening: 'snap' }))
	expectClosedPrintable('snap base', snapBase)
	expectClosedPrintable('snap lid', snapLid)
	expect(snapLid.analyze().signedVolume).not.toBeCloseTo(lid.analyze().signedVolume, 1)
	expect(snapBase.analyze().vertexCount).not.toBe(base.analyze().vertexCount)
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
	const lidBottom = baseBounds.maxZ + 1.2
	const prongTipWorld = lidBottom + snapLidBounds.minZ
	expect(prongTipWorld).toBeLessThan(baseBounds.maxZ)
	expect(prongTipWorld).toBeGreaterThan(baseBounds.maxZ - 9)
	for (const side of [-1, 1] as const) {
		const sideVerts = prongVertices.filter((v) => (side < 0 ? v.x < 0 : v.x > 0))
		const meanX = sideVerts.reduce((sum, v) => sum + v.x, 0) / sideVerts.length
		expect(Math.abs(Math.abs(meanX) - snapX)).toBeLessThan(1.5)
	}

	// Optional gasket and multipart output exclude the reference board.
	const noGasket = await runWithPrinting(() => enclosure.default({ gasket: false }))
	expect(noGasket.analyze().signedVolume).toBeLessThan(
		assembly.analyze().signedVolume - gasketV + 1
	)
	expect(pcbV).toBeGreaterThan(0)
	expect(buttonsV).toBeGreaterThan(0)
})

it('keeps enclosure snap clearance across the wall range and handles compensation/seat boundaries', async () => {
	for (const wall of [1.2, 2, 3, 4]) {
		const params = {
			wall: wall,
			fastening: 'snap',
		}
		const snapLid = await runWithPrinting(() => enclosure.lid(params as never), { Fit: 'loose' })
		const snapBase = await runWithPrinting(() => enclosure.base(params as never), { Fit: 'loose' })
		expectClosedPrintable(`snap lid wall ${wall}`, snapLid)
		expectClosedPrintable(`snap base wall ${wall}`, snapBase)
		expect(meshComponentCount(snapBase), `snap base wall ${wall} components`).toBe(1)
		expect(pointInMesh(snapBase, [0, 0, 0.5])).toBe(true)
		const plainLid = await runWithPrinting(() => enclosure.lid({ wall: wall }), {
			Fit: 'loose',
		})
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

	// Hole correction is applied at feature construction while the resolved
	// mating allowance stays independent of it.
	const compensation = {
		'Compensation enabled': true,
		'XY shrinkage': 0,
		'Z shrinkage': 0,
		Fit: 'sliding',
	}
	const holeOverrides0 = { ...compensation, 'Hole correction per side': 0 }
	const holeOverrides2 = { ...compensation, 'Hole correction per side': 2 }
	const lidHole0 = await runWithPrinting(() => enclosure.lid(), holeOverrides0)
	const lidHole2 = await runWithPrinting(() => enclosure.lid(), holeOverrides2)
	expectClosedPrintable('hole correction 0 lid', lidHole0)
	expectClosedPrintable('hole correction 2 lid', lidHole2)
	const fitHole0 = await withFixturePrinting(
		() => matingProfiles(circleProfile(8), { femaleShare: 0.5 }).report,
		holeOverrides0
	)
	const fitHole2 = await withFixturePrinting(
		() => matingProfiles(circleProfile(8), { femaleShare: 0.5 }).report,
		holeOverrides2
	)
	expect(fitHole0.allowanceSource).toBe('calibration')
	expect(fitHole2.allowanceSource).toBe('calibration')
	expect(fitHole0.requestedClearancePerSideMm).toBeCloseTo(0.15, 6)
	expect(fitHole2.requestedClearancePerSideMm).toBeCloseTo(0.15, 6)
	expect(fitHole2.nominalBoreDiameterMm).toBeCloseTo(fitHole0.nominalBoreDiameterMm, 6)
	const correctedHole0 = await withFixturePrinting(
		() => correctedHoleSizeMm(fitHole0.nominalBoreDiameterMm),
		holeOverrides0
	)
	const correctedHole2 = await withFixturePrinting(
		() => correctedHoleSizeMm(fitHole0.nominalBoreDiameterMm),
		holeOverrides2
	)
	expect(correctedHole2 - correctedHole0).toBeCloseTo(4, 6)
	const buttons0 = await runWithPrinting(() => enclosure.buttons(), {
		...compensation,
		'Hole correction per side': 0,
	})
	const buttons2 = await runWithPrinting(() => enclosure.buttons(), {
		...compensation,
		'Hole correction per side': 2,
	})
	expectClosedPrintable('hole correction 0 buttons', buttons0)
	expectClosedPrintable('hole correction 2 buttons', buttons2)
	expect(buttons0.analyze().signedVolume).toBeCloseTo(buttons2.analyze().signedVolume, 4)

	// A hole-only profile leaves outer/solid dimensions nominal: lid, base and
	// gasket bounds stay identical while feature holes grow.
	const baseHole0 = await runWithPrinting(() => enclosure.base(), holeOverrides0)
	const baseHole2 = await runWithPrinting(() => enclosure.base(), holeOverrides2)
	const gasketHole0 = await runWithPrinting(() => enclosure.gasket(), {
		...compensation,
		'Hole correction per side': 0,
	})
	const gasketHole2 = await runWithPrinting(() => enclosure.gasket(), {
		...compensation,
		'Hole correction per side': 2,
	})
	const b0 = bounds(baseHole0)
	const b2 = bounds(baseHole2)
	expect(b2.minX).toBeCloseTo(b0.minX, 4)
	expect(b2.maxX).toBeCloseTo(b0.maxX, 4)
	expect(b2.minY).toBeCloseTo(b0.minY, 4)
	expect(b2.maxY).toBeCloseTo(b0.maxY, 4)
	expect(b2.minZ).toBeCloseTo(b0.minZ, 4)
	expect(b2.maxZ).toBeCloseTo(b0.maxZ, 4)
	const l0 = bounds(lidHole0)
	const l2 = bounds(lidHole2)
	expect(l2.minX).toBeCloseTo(l0.minX, 4)
	expect(l2.maxX).toBeCloseTo(l0.maxX, 4)
	expect(l2.minY).toBeCloseTo(l0.minY, 4)
	expect(l2.maxY).toBeCloseTo(l0.maxY, 4)
	expect(l2.minZ).toBeCloseTo(l0.minZ, 4)
	expect(l2.maxZ).toBeCloseTo(l0.maxZ, 4)
	const g0 = bounds(gasketHole0)
	const g2 = bounds(gasketHole2)
	expect(g2.minX).toBeCloseTo(g0.minX, 4)
	expect(g2.maxX).toBeCloseTo(g0.maxX, 4)
	expect(g2.minY).toBeCloseTo(g0.minY, 4)
	expect(g2.maxY).toBeCloseTo(g0.maxY, 4)
	expect(g2.maxZ).toBeCloseTo(g0.maxZ, 4)
	expect(gasketHole0.analyze().signedVolume).toBeCloseTo(gasketHole2.analyze().signedVolume, 4)
	// Base mounting-seat bores receive the same feature-level correction as lid
	// mounting holes: a point that is solid inside the nominal seat wall falls
	// inside the corrected bore.
	const mountX = 60 / 2 - 6
	const mountY = 40 / 2 - 6
	expect(pointInMesh(baseHole0, [mountX + 2.4, mountY, 6])).toBe(true)
	expect(pointInMesh(baseHole2, [mountX + 2.4, mountY, 6])).toBe(false)
	expect(
		Math.abs(baseHole2.analyze().signedVolume - baseHole0.analyze().signedVolume)
	).toBeGreaterThan(0.1)

	// Declared boundary seat combinations build cleanly instead of throwing.
	const seatCombos = [
		{
			model: {
				fastening: 'insert',
				mountingHoleDiameter: 2,
				wall: 1.2,
				mountingInset: 4,
			},
			printing: {
				Fit: 'loose',
				'Compensation enabled': true,
				'Hole correction per side': 2,
			},
		},
		{
			model: {
				fastening: 'snap',
				mountingHoleDiameter: 2,
				wall: 1.2,
				mountingInset: 4,
			},
			printing: {
				Fit: 'loose',
				'Compensation enabled': true,
				'Hole correction per side': 2,
			},
		},
		{
			model: {
				fastening: 'insert',
				mountingHoleDiameter: 5,
				wall: 4,
				mountingInset: 4,
			},
			printing: {
				Fit: 'press',
				'Compensation enabled': true,
				'Hole correction per side': 2,
			},
		},
		{
			model: {
				fastening: 'snap',
				mountingHoleDiameter: 2,
				wall: 1.2,
				mountingInset: 12,
			},
			printing: {
				Fit: 'press',
				'Compensation enabled': true,
				'Hole correction per side': 2,
			},
		},
	] as const
	for (const [index, combo] of seatCombos.entries()) {
		const { mesh: comboBase } = await capture(
			`seat combo ${index}`,
			() => enclosure.base(combo.model as never),
			combo.printing
		)
		expectClosedPrintable(`seat combo ${index} base`, comboBase)
	}
	const { mesh: comboFull } = await capture(
		'seat combo full',
		() => enclosure.default(seatCombos[0].model as never),
		seatCombos[0].printing
	)
	expect(comboFull.analyze().faceCount).toBeGreaterThan(0)
	expect(comboFull.analyze().boundaryEdges).toBe(0)
})

it('matches articulated-arm end positions to forward kinematics and reports intermediate collision', async () => {
	const play = resolveMatingAllowance({ clearance: 0.2 })
	const defaultArm = await runWithPrinting(() => arm.default())
	expectClosedPrintable('arm default', defaultArm)
	const armMating = matingProfiles(
		ContourBase.from(
			Array.from({ length: 32 }, (_, i) => {
				const a = (2 * Math.PI * i) / 32
				return v2(3 * Math.cos(a), 3 * Math.sin(a))
			})
		),
		{ clearance: 0.2 }
	).report
	expect(armMating.nominalPinDiameterMm).toBeCloseTo(6, 6)
	expect(armMating.nominalBoreDiameterMm).toBeCloseTo(6 + 2 * play.perSideMm, 6)
	expect(armMating.requestedClearancePerSideMm).toBeCloseTo(play.perSideMm, 6)
	expect(armMating.allowanceSource).toBe(play.source)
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
	const { mesh: obstructed, details: collisionDetails } = await capture('obstructed', () =>
		arm.obstructed()
	)
	expectClosedPrintable('obstructed arm', obstructed)
	const path = detailFor<{
		path: { fromAngleDeg: number; toAngleDeg: number; originXMm: number; originZMm: number }
		report: {
			status: string
			minimumGapMm: number | null
			collisions: { poseT: number; measuredGapMm: number }[]
		}
	}>(collisionDetails, 'assembly-path', 'arm')
	expect(path.report.status).toBe('collision')
	expect(path.report.collisions.length).toBeGreaterThan(0)
	const shoulder = (30 * Math.PI) / 180
	const elbow = (60 * Math.PI) / 180
	const elbowX = 60 * Math.sin(shoulder)
	const elbowZ = 22 + 60 * Math.cos(shoulder)
	expect(path.path.fromAngleDeg).toBe(0)
	expect(path.path.toAngleDeg).toBe(60)
	expect(path.path.originXMm).toBeCloseTo(elbowX, 6)
	expect(path.path.originZMm).toBeCloseTo(elbowZ, 6)
	const firstCollision = path.report.collisions[0]!
	expect(firstCollision.poseT).toBeGreaterThan(0.15)
	expect(firstCollision.poseT).toBeLessThan(0.45)
	expect(firstCollision.measuredGapMm).toBeLessThan(0)
	// The obstacle is placed on the actual elbow-sweep centreline.
	const obstacleCenter = bounds(await resolveMesh(arm.obstacle()))
	const midAngle = shoulder + elbow / 2
	const expectedX = elbowX + 50 * 0.55 * Math.sin(midAngle)
	const expectedZ = elbowZ + 50 * 0.55 * Math.cos(midAngle)
	expect((obstacleCenter.minX + obstacleCenter.maxX) / 2).toBeCloseTo(expectedX, 2)
	expect((obstacleCenter.minZ + obstacleCenter.maxZ) / 2).toBeCloseTo(expectedZ, 2)
})

it('builds a closed branching duct and reports wall, drainage and probe clearance', async () => {
	const duct = await runWithPrinting(() => manifold.default())
	const inspect = await resolveMesh(manifold.inspection())
	const stats = expectClosedPrintable('manifold', duct)
	expectClosedPrintable('manifold inspection', inspect)
	expect(inspect.analyze().signedVolume).toBeGreaterThan(0)
	expect(inspect.analyze().signedVolume).toBeLessThan(stats.volume)
	expect(manifold.duct).toBe(manifold.default)
	expect(manifold.complete).toBe(manifold.default)
	expect(manifold.section).toBe(manifold.inspection)
	const section = 24
	const wall = 3
	const bore = section - 2 * wall
	const featureReport = analyzePrintFeatures(duct, {
		profile: {
			name: 'duct-wall',
			minWallMm: wall,
			minPinMm: wall,
			minSlotMm: wall,
			minEmbossMm: wall,
			minEngraveMm: wall,
		},
		diagnostics: 'silent',
	})
	expect(featureReport.profileName).toBe('duct-wall')
	expect(featureReport.profile.minWallMm).toBeCloseTo(3, 6)
	const walls = featureReport.measurements.filter((m) => m.kind === 'wall')
	expect(walls.length).toBeGreaterThan(0)
	expect(walls.every((m) => m.measuredMm > 0)).toBe(true)
	const drain = await drainCavities(duct, { diagnostics: 'silent' })
	expect(drain.status).toBe('clear')
	expect(drain.report.measurements.cavityCount).toBe(0)
	expect(drain.report.measurements.trappedCavityCount).toBe(0)
	expect(drain.report.verification.connected).toBe(true)
	expect(drain.report.sourceRetained).toBe(true)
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

it('resolves fixture-backed fits per material across rack and enclosure parts', async () => {
	const materialCases = [
		{ material: 'pla', perSide: 0.15 },
		{ material: 'petg', perSide: 0.27 },
	] as const
	const rackParts: Record<string, AMesh[]> = { pla: [], petg: [] }
	const enclosureParts: Record<string, AMesh[]> = { pla: [], petg: [] }
	const fitProfile = ContourBase.from(
		Array.from({ length: 32 }, (_, i) => {
			const a = (2 * Math.PI * i) / 32
			return v2(4 * Math.cos(a), 4 * Math.sin(a))
		})
	)
	for (const { material, perSide } of materialCases) {
		const overrides = { Material: material, Fit: 'sliding' }
		const fit = await withFixturePrinting(() => matingProfiles(fitProfile).report, overrides)
		expect(fit.allowanceSource).toBe('calibration')
		expect(fit.requestedClearancePerSideMm).toBeCloseTo(perSide, 6)
		for (const [label, fn] of [
			['hub', () => coatRack.hub({ rodDiameter: 19 } as never)],
			['foot', () => coatRack.foot({ rodDiameter: 19 } as never)],
			['centerHooks', () => coatRack.centerHooks({ rodDiameter: 19 } as never)],
			['sideHooks', () => coatRack.sideHooks({ rodDiameter: 19 } as never)],
		] as const) {
			const mesh = await runWithPrinting(fn, overrides)
			expectClosedPrintable(`rack ${material} ${label}`, mesh)
			rackParts[material]!.push(mesh)
		}
		for (const [label, fn] of [
			['base', () => enclosure.base()],
			['lid', () => enclosure.lid()],
			['buttons', () => enclosure.buttons()],
			['gasket', () => enclosure.gasket()],
		] as const) {
			const mesh = await runWithPrinting(fn, overrides)
			expectClosedPrintable(`enclosure ${material} ${label}`, mesh)
			enclosureParts[material]!.push(mesh)
		}
	}
	for (let i = 0; i < rackParts.pla!.length; i++)
		expect(
			Math.abs(
				rackParts.pla![i]!.analyze().signedVolume - rackParts.petg![i]!.analyze().signedVolume
			)
		).toBeGreaterThan(0.001)
	for (let i = 0; i < enclosureParts.pla!.length; i++)
		expect(
			Math.abs(
				enclosureParts.pla![i]!.analyze().signedVolume -
					enclosureParts.petg![i]!.analyze().signedVolume
			)
		).toBeGreaterThan(0.0001)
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
			const mesh = await runWithPrinting(
				() => (fn as (o: unknown) => unknown)(fixture.default),
				fixture.defaultPrinting
			)
			expect(mesh.analyze().faceCount, `${fixture.id}#${exportName}`).toBeGreaterThan(0)
		}
		const defaultFn = mod.default as (o: Record<string, unknown>) => unknown
		for (const [label, range] of Object.entries(fixture.limits)) {
			if (typeof range[0] !== 'number') continue
			for (const value of range as readonly [number, number]) {
				const args: Record<string, unknown> = {}
				let cursor = args
				const segments = label.split('.')
				for (const segment of segments.slice(0, -1)) {
					const next: Record<string, unknown> = {}
					cursor[segment] = next
					cursor = next
				}
				cursor[segments[segments.length - 1]!] = value
				const mesh = await runWithPrinting(() => defaultFn(args), fixture.defaultPrinting)
				expect(mesh.analyze().faceCount, `${fixture.id} ${label}=${value}`).toBeGreaterThan(0)
			}
		}
		for (const path of [...fixture.defaultConfig, ...fixture.alternateConfig]) {
			expect(existsSync(path), path).toBe(true)
			expect(readFileSync(path, 'utf8')).toContain('version: 1')
		}
		const alternate = await runWithPrinting(
			() => defaultFn(fixture.alternate),
			fixture.alternatePrinting
		)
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

function rackSocketDiameterFromPoints(points: readonly { x: number; y: number; z: number }[]) {
	const maxZ = Math.max(...points.map((p) => p.z))
	let radius = Number.POSITIVE_INFINITY
	for (const point of points)
		if (Math.abs(point.z - maxZ) < 1e-3) radius = Math.min(radius, Math.hypot(point.x, point.y))
	return 2 * radius
}

function circleProfile(diameter: number, segments = 32) {
	return ContourBase.from(
		Array.from({ length: segments }, (_, i) => {
			const a = (2 * Math.PI * i) / segments
			return v2((diameter / 2) * Math.cos(a), (diameter / 2) * Math.sin(a))
		})
	)
}

function rectangleProfile(length: number, width: number) {
	return ContourBase.from([
		v2(-length / 2, -width / 2),
		v2(length / 2, -width / 2),
		v2(length / 2, width / 2),
		v2(-length / 2, width / 2),
	])
}

it('compiles default and alternate parameter configs with the CLI and matches direct dimensions/volume', async () => {
	const modules = {
		'coat-rack': { mod: coatRack, key: 'hub' },
		lego: { mod: lego, key: 'default' },
		'electronics-enclosure': { mod: enclosure, key: 'default' },
		'articulated-arm': { mod: arm, key: 'default' },
		'duct-manifold': { mod: manifold, key: 'default' },
	} as const
	const cases = INTEGRATION_DEMO_FIXTURES.flatMap((fixture) => [
		{
			id: fixture.id,
			label: `${fixture.id}-default`,
			mod: modules[fixture.id as keyof typeof modules]!,
			params: fixture.default,
			printing: fixture.defaultPrinting,
			config: fixture.defaultConfig[0]!,
		},
		{
			id: fixture.id,
			label: `${fixture.id}-alternate`,
			mod: modules[fixture.id as keyof typeof modules]!,
			params: fixture.alternate,
			printing: fixture.alternatePrinting,
			config: fixture.alternateConfig[0]!,
		},
	])
	const viewerMessages: Array<{ message: any; transfer?: Transferable[] }> = []
	const previousSelf = (globalThis as { self?: unknown }).self
	const fakeSelf: any = {
		addEventListener() {},
		postMessage(message: unknown, transfer?: Transferable[]) {
			viewerMessages.push({ message, transfer })
		},
	}
	;(globalThis as { self?: unknown }).self = fakeSelf
	await import('../worker/vite.worker')
	const renderViewer = async (
		id: string,
		entry: string,
		generation: GenerationParameters,
		model: Record<string, unknown>,
		requestId: string
	): Promise<{ mesh: AMesh; pack: Record<string, unknown> }> => {
		await fakeSelf.onmessage({
			data: {
				requestId,
				type: 'render',
				args: [`/${id}`, entry, generation, model],
			},
		})
		const response = viewerMessages.find((entry) => entry.message?.requestId === requestId)
		if (!response) throw new Error(`viewer did not answer ${requestId}`)
		if (response.message.error) throw new Error(response.message.error)
		const pack = response.message.result
		return { mesh: unpackMesh(pack), pack }
	}
	const analyzeViewer = async (pack: Record<string, unknown>, requestId: string) => {
		const copy = {
			vertices: (pack.vertices as Float32Array).slice(),
			indices: (pack.indices as Uint32Array).slice(),
			...(pack.hostAnalysis ? { hostAnalysis: pack.hostAnalysis } : {}),
		}
		await fakeSelf.onmessage({
			data: { requestId, type: 'analyzePack', args: [copy] },
		})
		const response = viewerMessages.find((entry) => entry.message?.requestId === requestId)
		if (!response) throw new Error(`viewer did not answer ${requestId}`)
		if (response.message.error) throw new Error(response.message.error)
		return response.message.result as Record<string, unknown>
	}
	const workerArgsFor = (id: string, mod: Record<string, unknown>, config: string) => {
		const meta = extractParameterMetadata(readFileSync(`example/${id}.sculpt.ts`, 'utf8'))
		const modelConfig = Object.fromEntries(
			Object.entries(meta.functions.default ?? {}).filter(([label]) => !label.startsWith('lib:'))
		)
		const libraryConfig = (mod.libraryParameters as { config?: ParametersConfig } | undefined)
			?.config
		const store = decodeStoreParameters(
			readFileSync(config, 'utf8'),
			config,
			{},
			{
				modelConfig,
				libraryConfig,
			}
		)
		const snapshot = snapshotFromStore(store)
		const flat: GenerationParameters = { ...defaultGlobals }
		for (const [label, value] of Object.entries(flattenModelValues(snapshot.model)))
			flat[`model:${label}`] = value
		for (const [pkg, bucket] of Object.entries(snapshot.libraries))
			for (const [label, value] of Object.entries(bucket)) flat[`lib:${pkg}:${label}`] = value
		return splitDispatchParameters(flat)
	}
	const limit = Math.max(2, Math.min(4, availableParallelism()))
	const results = new Map<string, { out: string; stderr?: string; error?: string }>()
	let next = 0
	async function worker() {
		while (true) {
			const index = next++
			if (index >= cases.length) return
			const item = cases[index]!
			const out = join(cliDir, `${item.label}-${cliSequence++}.stl`)
			try {
				const compiled = await compileCli([
					'bin/tsculpt.cjs',
					'compile',
					`example/${item.id}.sculpt.ts`,
					'--params-file',
					item.config,
					'-e',
					item.mod.key,
					'--verbose',
					'info',
					'-o',
					out,
				])
				results.set(item.label, { out, stderr: compiled.stderr })
			} catch (error) {
				results.set(item.label, {
					out,
					error: error instanceof Error ? error.message : String(error),
				})
			}
		}
	}
	await Promise.all(Array.from({ length: limit }, () => worker()))
	for (const item of cases) {
		const { label } = item
		const result = results.get(label)!
		expect(result.error, `${label} CLI compile`).toBeUndefined()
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
		const min = [Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY]
		const max = [Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY]
		for (let i = 0; i < positions.length; i += 3)
			for (let axis = 0; axis < 3; axis++) {
				min[axis] = Math.min(min[axis]!, positions[i + axis]!)
				max[axis] = Math.max(max[axis]!, positions[i + axis]!)
			}
		if (label === 'coat-rack-default') {
			// The nearest top rim to the origin is the centre socket. Losing the
			// PLA sliding calibration changes its diameter but not the hub bounds.
			let radius = Number.POSITIVE_INFINITY
			for (let i = 0; i < positions.length; i += 3) {
				if (positions[i + 2] === max[2])
					radius = Math.min(radius, Math.hypot(positions[i]!, positions[i + 1]!))
			}
			expect(2 * radius, 'CLI centre socket diameter (mm)').toBeCloseTo(18.3, 2)
		}
		const direct = await runWithPrinting(
			() => (item.mod.mod as Record<string, (o: unknown) => unknown>)[item.mod.key]!(item.params),
			item.printing
		)
		const db = bounds(direct)
		expect(Math.abs(min[0]! - db.minX), `${label} minX`).toBeLessThan(0.05)
		expect(Math.abs(max[0]! - db.maxX), `${label} maxX`).toBeLessThan(0.05)
		expect(Math.abs(min[1]! - db.minY), `${label} minY`).toBeLessThan(0.05)
		expect(Math.abs(max[1]! - db.maxY), `${label} maxY`).toBeLessThan(0.05)
		expect(Math.abs(min[2]! - db.minZ), `${label} minZ`).toBeLessThan(0.05)
		expect(Math.abs(max[2]! - db.maxZ), `${label} maxZ`).toBeLessThan(0.05)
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
				(x0 * (y1 * z2 - z1 * y2) - y0 * (x1 * z2 - z1 * x2) + z0 * (x1 * y2 - y1 * x2)) / 6
		}
		const directVolume = Math.abs(direct.analyze().signedVolume)
		expect(
			Math.abs(Math.abs(stlVolume) - directVolume) / Math.max(directVolume, 1),
			`${label} volume`
		).toBeLessThan(0.005)
		// The viewer worker resolves the saved configuration independently of
		// the CLI and direct calls; compare bounds and a material-sensitive rack
		// socket measurement.
		const workerArgs = workerArgsFor(item.id, item.mod.mod as Record<string, unknown>, item.config)
		const viewerResult = await renderViewer(
			item.id,
			item.mod.key,
			workerArgs.generation,
			workerArgs.model,
			`integration-${label}`
		)
		const viewer = viewerResult.mesh
		if (item.id === 'lego' && label.endsWith('alternate')) {
			// Selecting SLA once in the saved config must produce host reports with
			// the 0.3 mm wall threshold through both CLI and viewer worker paths.
			expect(result.stderr, `${label} CLI host report`).toContain('sla')
			expect(result.stderr, `${label} CLI wall threshold`).toContain('0.3')
			// Render delivers geometry first with only a deferred analysis request;
			// the report arrives with the matching analysis result.
			const renderDiagnostics =
				(
					viewerResult.pack as {
						diagnostics?: { details?: { check?: string } }[]
					}
				).diagnostics ?? []
			expect(renderDiagnostics.some((entry) => entry.details?.check === 'print-feature')).toBe(
				false
			)
			expect((viewerResult.pack as { hostAnalysis?: unknown }).hostAnalysis).toEqual({
				profile: 'sla',
				label: 'default',
			})
			const analysis = await analyzeViewer(viewerResult.pack, `analysis-${label}`)
			const hostDiagnostics = analysis.hostDiagnostics as
				| {
						message?: string
						details?: { check?: string; profile?: string; minWallMm?: number }
				  }[]
				| undefined
			const hostReport = hostDiagnostics?.find((entry) => entry.details?.check === 'print-feature')
			expect(hostReport, `${label} viewer host report`).toBeDefined()
			expect(hostReport!.details!.profile).toBe('sla')
			expect(hostReport!.details!.minWallMm).toBeCloseTo(0.3, 6)
			expect(hostReport!.message).toContain('0.3')
		}
		const vb = bounds(viewer)
		expect(Math.abs(vb.minX - min[0]!), `${label} viewer minX`).toBeLessThan(0.05)
		expect(Math.abs(vb.maxX - max[0]!), `${label} viewer maxX`).toBeLessThan(0.05)
		expect(Math.abs(vb.minY - min[1]!), `${label} viewer minY`).toBeLessThan(0.05)
		expect(Math.abs(vb.maxY - max[1]!), `${label} viewer maxY`).toBeLessThan(0.05)
		expect(Math.abs(vb.minZ - min[2]!), `${label} viewer minZ`).toBeLessThan(0.05)
		expect(Math.abs(vb.maxZ - max[2]!), `${label} viewer maxZ`).toBeLessThan(0.05)
		if (item.id === 'coat-rack') {
			const cliPoints: { x: number; y: number; z: number }[] = []
			for (let i = 0; i < positions.length; i += 3)
				cliPoints.push({ x: positions[i]!, y: positions[i + 1]!, z: positions[i + 2]! })
			const viewerSocket = rackSocketDiameterFromPoints(viewer.vectors)
			const cliSocket = rackSocketDiameterFromPoints(cliPoints)
			expect(viewerSocket, `${label} viewer socket`).toBeCloseTo(cliSocket, 2)
			expect(viewerSocket, `${label} calibrated socket`).toBeCloseTo(
				label.endsWith('default') ? 18.3 : 22.9,
				2
			)
		}
	}
	;(globalThis as { self?: unknown }).self = previousSelf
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
		const libraryConfig = (mod.libraryParameters as { config?: ParametersConfig } | undefined)
			?.config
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
		const store = decodeStoreParameters(
			readFileSync(file, 'utf8'),
			file,
			{},
			{
				modelConfig,
				libraryConfig,
			}
		)
		const snapshot = snapshotFromStore(store)
		expect(snapshot.libraries['tsculpt/manufacturing']).toBeDefined()
		expect(snapshot.libraries['tsculpt/manufacturing']!.Fit).toBeTypeOf('string')
		// Viewer edit: change the Fit library control and a model control.
		const editedModel = { ...snapshot.model, ventCount: 2 }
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
		const flat: Record<string, unknown> = flattenModelValues(editedSnapshot.model)
		for (const [pkg, bucket] of Object.entries(snapshotFromStore(editedStore).libraries))
			for (const [label, value] of Object.entries(bucket)) flat[`lib:${pkg}:${label}`] = value
		const args = reconstructParameterArguments(meta.bindings.default!, flat)
		const libraryOverrides = {
			...(editedSnapshot.libraries['tsculpt/manufacturing'] as Record<string, unknown>),
		}
		const editedMesh = await runWithPrinting(() => enclosure.default(args), libraryOverrides)
		expectClosedPrintable('viewer edited enclosure', editedMesh)
		const baseFit = await withFixturePrinting(
			() => matingProfiles(rectangleProfile(60, 40)).report,
			libraryOverrides
		)
		expect(baseFit.allowanceSource).toBe('calibration')
		expect(baseFit.requestedClearancePerSideMm).toBeCloseTo(0, 6)
		const moreVents = await runWithPrinting(
			() => enclosure.default({ ...(args as Record<string, unknown>), ventCount: 5 } as never),
			libraryOverrides
		)
		expectClosedPrintable('five-vent enclosure', moreVents)
		expect(moreVents.analyze().signedVolume).toBeLessThan(editedMesh.analyze().signedVolume)
		const expectedPlacements = (editedModel as Record<string, unknown>).gasket ? 4 : 3
		const scene = await withFixturePrinting(
			() => enclosure.multipart(args as never),
			libraryOverrides
		)
		expect(scene.parts).toHaveLength(expectedPlacements)
		expect(scene.placements).toHaveLength(expectedPlacements)
		expect(scene.parts.map((part) => part.id)).not.toContain('pcb')
	}
})
