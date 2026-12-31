import { describe, expect, it } from 'vitest'
import { cavityDrainage, drainCavities, ensureCavityDrainage } from './cavity-drainage'
import { withDiagnostics } from './diagnostics'
import { box } from './geometries'
import { analyzeGeometry } from './geometry-utils'
import { frameBase } from './local-coordinate-frames'
import { v3 } from './types/builders'
import { type AMesh, MeshBase } from './types/mesh'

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

function reversed(mesh: AMesh): MeshBase {
	return new MeshBase({
		faces: mesh.faces.map((face) => [face[0], face[2], face[1]] as [number, number, number]),
		vectors: mesh.vectors.map((v) => v3(v[0], v[1], v[2])),
	})
}

/**
 * Closed body 40×24×12 with two isolated 12×12×8 chambers centered at x=-8
 * and x=+8. Bottom/top walls are 2 mm thick and the chambers are separated by
 * 4 mm of material, so each chamber needs its own drain and vent.
 */
function twoChamberShell(wallZ = 2): MeshBase {
	const innerZ = 6 - wallZ
	const outer = box({ radius: v3(20, 12, 6) })
	const chamberA = reversed(box({ radius: v3(6, 6, innerZ), center: v3(-8, 0, 0) }))
	const chamberB = reversed(box({ radius: v3(6, 6, innerZ), center: v3(8, 0, 0) }))
	return mergeMeshes(outer, chamberA, chamberB)
}

/** Two chambers where chamber-2 has a 0.5 mm top wall and chamber-1 has 2 mm walls. */
function partiallyThinTwoChamberShell(): MeshBase {
	const outer = box({ radius: v3(20, 12, 6) })
	const chamberA = reversed(box({ radius: v3(6, 6, 4), center: v3(-8, 0, 0) }))
	const chamberB = reversed(box({ radius: v3(6, 6, 4), center: v3(8, 0, 1.5) }))
	return mergeMeshes(outer, chamberA, chamberB)
}

/** Outer box with a non-centrally-symmetric tetrahedron cavity at (0..2, 0..3, 0..4). */
function tetrahedronCavityShell(): MeshBase {
	const outer = box({ radius: v3(10, 10, 10) })
	const cavity = new MeshBase({
		vectors: [v3(0, 0, 0), v3(2, 0, 0), v3(0, 3, 0), v3(0, 0, 4)],
		// Reversed tetrahedron faces (negative signed volume cavity).
		faces: [
			[0, 1, 2],
			[0, 3, 1],
			[1, 3, 2],
			[0, 2, 3],
		],
	})
	return mergeMeshes(outer, cavity)
}

function faceSignature(mesh: AMesh): string {
	return JSON.stringify([mesh.faces, mesh.vectors])
}

describe('cavity drainage', () => {
	it('detects two isolated chambers and verifies low drains and high vents for each', async () => {
		const shell = twoChamberShell()
		const before = faceSignature(shell)
		const statsBefore = analyzeGeometry(shell, { diagnostics: 'silent' })
		expect(statsBefore.isWatertight).toBe(true)
		expect(statsBefore.signedVolume).toBeGreaterThan(0)
		const result = await drainCavities(shell, {
			drainDiameterMm: 3,
			ventDiameterMm: 2,
			minWallMm: 0.8,
			diagnostics: 'silent',
		})
		expect(result.ok).toBe(true)
		expect(result.status).toBe('drained')
		expect(faceSignature(shell)).toBe(before)
		expect(result.report.cavities).toHaveLength(2)
		expect(result.report.openings).toHaveLength(4)
		expect(result.report.trappedChambers).toHaveLength(0)
		expect(result.report.residualPockets).toHaveLength(0)
		expect(result.report.verification.connected).toBe(true)
		expect(result.report.verification.outputValid).toBe(true)
		expect(result.report.verification.residualCavityCount).toBe(0)
		expect(result.report.sourceRetained).toBe(false)
		expect(result.report.measurements.cavityCount).toBe(2)
		expect(result.report.measurements.drainedCavityCount).toBe(2)
		expect(result.report.measurements.openingCount).toBe(4)

		for (const chamber of result.report.cavities) {
			expect(chamber.status).toBe('drained')
			expect(chamber.drain).toBeDefined()
			expect(chamber.vent).toBeDefined()
			const drain = chamber.drain!
			const vent = chamber.vent!
			expect(drain.role).toBe('drain')
			expect(vent.role).toBe('vent')
			expect(drain.diameterMm).toBe(3)
			expect(vent.diameterMm).toBe(2)
			expect(drain.verified).toBe(true)
			expect(vent.verified).toBe(true)
			expect(drain.wallThicknessMm).toBeCloseTo(2, 3)
			expect(vent.wallThicknessMm).toBeCloseTo(2, 3)
			expect(drain.remainingWallMm).toBeCloseTo(2, 3)
			expect(vent.remainingWallMm).toBeCloseTo(2, 3)
			expect(drain.locationBuildFrame[2]).toBeCloseTo(-4, 4)
			expect(vent.locationBuildFrame[2]).toBeCloseTo(4, 4)
			expect(drain.directionBuildFrame).toEqual([0, 0, -1])
			expect(vent.directionBuildFrame).toEqual([0, 0, 1])
			expect(drain.exitBuildFrame[2]).toBeCloseTo(-6, 4)
			expect(vent.exitBuildFrame[2]).toBeCloseTo(6, 4)
			expect(chamber.boundsPartFrame.min[2]).toBeCloseTo(-4, 6)
			expect(chamber.boundsPartFrame.max[2]).toBeCloseTo(4, 6)
			expect(chamber.volumeMm3).toBeCloseTo(12 * 12 * 8, 3)
		}
		// One drain/vent pair sits on each chamber's footprint at the two x locations.
		const drainXs = result.report.cavities
			.map((chamber) => chamber.drain!.locationPartFrame[0])
			.sort((a, b) => a - b)
		expect(drainXs[0]).toBeGreaterThan(-14)
		expect(drainXs[0]).toBeLessThan(-2)
		expect(drainXs[1]).toBeGreaterThan(2)
		expect(drainXs[1]).toBeLessThan(14)

		const outputStats = analyzeGeometry(result.mesh, { diagnostics: 'silent' })
		expect(outputStats.isWatertight).toBe(true)
		expect(outputStats.isManifold).toBe(true)
		expect(outputStats.isConsistentOrientation).toBe(true)
		expect(outputStats.signedVolume).toBeGreaterThan(0)
		expect(outputStats.volume).toBeLessThan(statsBefore.volume)
		expect(outputStats.volume).toBeGreaterThan(0)
	})

	it('recomputes drain and vent accessibility for a reversed build orientation while part measurements stay comparable', async () => {
		const shell = twoChamberShell()
		const upright = await drainCavities(shell, {
			diagnostics: 'silent',
		})
		const reversedBuild = frameBase({ z: [0, 0, -1], xHint: [1, 0, 0] })
		const rotated = await drainCavities(shell, {
			buildFrame: reversedBuild,
			diagnostics: 'silent',
		})
		expect(upright.ok).toBe(true)
		expect(rotated.ok).toBe(true)
		expect(rotated.report.buildFrame.zAxis).toEqual([0, 0, -1])
		expect(rotated.report.cavities).toHaveLength(2)
		for (let i = 0; i < upright.report.cavities.length; i++) {
			const base = upright.report.cavities[i]!
			const turned = rotated.report.cavities[i]!
			expect(turned.boundsPartFrame).toEqual(base.boundsPartFrame)
			expect(turned.centroidPartFrame[0]).toBeCloseTo(base.centroidPartFrame[0], 6)
			expect(turned.centroidPartFrame[1]).toBeCloseTo(base.centroidPartFrame[1], 6)
			expect(turned.centroidPartFrame[2]).toBeCloseTo(base.centroidPartFrame[2], 6)
			expect(turned.volumeMm3).toBeCloseTo(base.volumeMm3, 6)
			// Reversed build +Z points to part -Z: the old vent site becomes the drain.
			expect(turned.drain!.locationPartFrame[2]).toBeCloseTo(base.vent!.locationPartFrame[2], 3)
			expect(turned.vent!.locationPartFrame[2]).toBeCloseTo(base.drain!.locationPartFrame[2], 3)
			expect(turned.drain!.locationBuildFrame[2]).toBeCloseTo(-base.vent!.locationBuildFrame[2], 3)
			expect(turned.vent!.locationBuildFrame[2]).toBeCloseTo(-base.drain!.locationBuildFrame[2], 3)
			expect(turned.drain!.wallThicknessMm).toBeCloseTo(base.vent!.wallThicknessMm, 3)
			expect(turned.vent!.wallThicknessMm).toBeCloseTo(base.drain!.wallThicknessMm, 3)
		}
	})

	it('retains the source and reports trapped chambers locally when every candidate violates wall limits', async () => {
		const shell = twoChamberShell()
		const before = faceSignature(shell)
		const outcome = await withDiagnostics(async () =>
			drainCavities(shell, {
				minWallMm: 5,
				diagnostics: 'auto',
			})
		)
		const result = await outcome.value
		expect(result.ok).toBe(false)
		expect(result.status).toBe('trapped')
		expect(result.report.sourceRetained).toBe(true)
		expect(result.mesh).toBe(shell)
		expect(faceSignature(shell)).toBe(before)
		expect(faceSignature(result.mesh)).toBe(before)
		expect(result.report.trappedChambers).toHaveLength(2)
		expect(result.report.residualPockets).toHaveLength(2)
		expect(result.report.openings).toHaveLength(0)
		for (const chamber of result.report.cavities) {
			expect(chamber.status).toBe('trapped')
			expect(chamber.trappedReason).toMatch(/wall-limit/)
			expect(chamber.rejectedSites).toBeGreaterThan(0)
			expect(chamber.rejectionReasons).toContain('drain:wall-limit')
			expect(chamber.rejectionReasons).toContain('vent:wall-limit')
		}
		const warnings = outcome.diagnostics.filter(
			(entry) =>
				entry.severity === 'warning' &&
				entry.source === 'cavity-drainage' &&
				entry.code === 'cavity-trapped'
		)
		expect(warnings).toHaveLength(2)
		expect(warnings.map((entry) => entry.details?.chamberId).sort()).toEqual([
			'chamber-1',
			'chamber-2',
		])
		for (const warning of warnings) {
			expect(warning.message).toContain('source retained')
		}

		const silent = await withDiagnostics(async () =>
			drainCavities(shell, { minWallMm: 5, diagnostics: 'silent' })
		)
		expect(silent.value.ok).toBe(false)
		expect(silent.diagnostics.some((entry) => entry.code === 'cavity-trapped')).toBe(false)

		// Limits are scoped to each evaluation: the same source drains with a
		// loose limit after the strict attempt failed.
		const loose = await drainCavities(shell, { minWallMm: 0.8, diagnostics: 'silent' })
		expect(loose.ok).toBe(true)
		expect(loose.report.measurements.minWallMm).toBe(0.8)
	})

	it('checks forbidden surfaces before cutting and rejects every opening on a protected face', async () => {
		const shell = twoChamberShell()
		const before = faceSignature(shell)
		const result = await drainCavities(shell, {
			// Protect the bottom and top exterior planes without relying on face indices.
			forbiddenSurfaces: [
				{ id: 'bottom-mating-face', normal: [0, 0, -1], point: [0, 0, -6] },
				{ id: 'top-mating-face', normal: [0, 0, 1], point: [0, 0, 6] },
			],
			diagnostics: 'silent',
		})
		expect(result.ok).toBe(false)
		expect(result.status).toBe('trapped')
		expect(result.mesh).toBe(shell)
		expect(faceSignature(shell)).toBe(before)
		expect(result.report.trappedChambers).toHaveLength(2)
		for (const chamber of result.report.trappedChambers) {
			expect(chamber.rejectionReasons).toContain('drain:forbidden-surface')
			expect(chamber.rejectionReasons).toContain('vent:forbidden-surface')
		}

		// Protecting only the exterior top face blocks vents but not drains;
		// each chamber still needs both, so the source is retained.
		const oneSide = await drainCavities(shell, {
			forbiddenSurfaces: [{ id: 'top-mating-face', normal: [0, 0, 1], point: [0, 0, 6] }],
			diagnostics: 'silent',
		})
		expect(oneSide.ok).toBe(false)
		expect(oneSide.status).toBe('trapped')
		expect(oneSide.mesh).toBe(shell)
		for (const chamber of oneSide.report.trappedChambers) {
			expect(chamber.rejectionReasons).not.toContain('drain:forbidden-surface')
			expect(chamber.rejectionReasons).toContain('vent:forbidden-surface')
			expect(chamber.drain).toBeUndefined()
			expect(chamber.vent).toBeUndefined()
			expect(chamber.openings).toHaveLength(0)
		}
		expect(oneSide.report.openings).toHaveLength(0)
	})

	it('reports measurements in the requested part frame and handles a clear shell', async () => {
		const shell = twoChamberShell()
		const partFrame = frameBase({ origin: [10, 0, 0], z: [0, 1, 0], xHint: [1, 0, 0] })
		const result = await drainCavities(shell, {
			partFrame,
			diagnostics: 'silent',
		})
		expect(result.ok).toBe(true)
		expect(result.report.partFrame).toEqual({
			origin: [10, 0, 0],
			xAxis: [1, 0, 0],
			yAxis: [0, 0, -1],
			zAxis: [0, 1, 0],
			handedness: 1,
		})
		// The part frame maps part coordinates into the supplied mesh; reports
		// invert it, so the -x chamber at input x=-8 reports part x=-18.
		const xs = result.report.cavities
			.map((chamber) => chamber.centroidPartFrame[0])
			.sort((a, b) => a - b)
		expect(xs[0]).toBeCloseTo(-18, 3)
		expect(xs[1]).toBeCloseTo(-2, 3)
		for (const chamber of result.report.cavities) {
			const drain = chamber.drain!
			const vent = chamber.vent!
			expect(drain.directionBuildFrame).toEqual([0, 0, -1])
			expect(vent.directionBuildFrame).toEqual([0, 0, 1])
			expect(drain.directionPartFrame[0]).toBeCloseTo(0, 6)
			expect(drain.directionPartFrame[1]).toBeCloseTo(1, 6)
			expect(drain.directionPartFrame[2]).toBeCloseTo(0, 6)
			expect(vent.directionPartFrame[0]).toBeCloseTo(0, 6)
			expect(vent.directionPartFrame[1]).toBeCloseTo(-1, 6)
			expect(vent.directionPartFrame[2]).toBeCloseTo(0, 6)
			const backToMeshDrain = partFrame.direction(
				drain.directionPartFrame as [number, number, number]
			)
			const backToMeshVent = partFrame.direction(
				vent.directionPartFrame as [number, number, number]
			)
			expect(backToMeshDrain[2]).toBeCloseTo(-1, 6)
			expect(backToMeshVent[2]).toBeCloseTo(1, 6)
		}

		const solid = box({ radius: v3(10, 10, 5) })
		const solidBefore = faceSignature(solid)
		const clear = await drainCavities(solid, { diagnostics: 'silent' })
		expect(clear.ok).toBe(true)
		expect(clear.status).toBe('clear')
		expect(clear.mesh).toBe(solid)
		expect(faceSignature(solid)).toBe(solidBefore)
		expect(clear.report.cavities).toHaveLength(0)
		expect(clear.report.measurements.cavityCount).toBe(0)
	})

	it('keeps the part-frame centroid comparable for a non-symmetric cavity under a rotated build frame', async () => {
		const shell = tetrahedronCavityShell()
		const base = await drainCavities(shell, {
			drainDiameterMm: 0.5,
			ventDiameterMm: 0.5,
			diagnostics: 'silent',
		})
		const rotatedBuild = frameBase({
			z: [0, Math.sin(Math.PI / 6), Math.cos(Math.PI / 6)],
			xHint: [1, 0, 0],
		})
		const rotated = await drainCavities(shell, {
			buildFrame: rotatedBuild,
			drainDiameterMm: 0.5,
			ventDiameterMm: 0.5,
			diagnostics: 'silent',
		})
		for (const result of [base, rotated]) {
			expect(result.report.cavities).toHaveLength(1)
			const chamber = result.report.cavities[0]!
			expect(chamber.boundsPartFrame.min[0]).toBeCloseTo(0, 6)
			expect(chamber.boundsPartFrame.min[1]).toBeCloseTo(0, 6)
			expect(chamber.boundsPartFrame.min[2]).toBeCloseTo(0, 6)
			expect(chamber.boundsPartFrame.max[0]).toBeCloseTo(2, 6)
			expect(chamber.boundsPartFrame.max[1]).toBeCloseTo(3, 6)
			expect(chamber.boundsPartFrame.max[2]).toBeCloseTo(4, 6)
			expect(chamber.centroidPartFrame[0]).toBeCloseTo(1, 6)
			expect(chamber.centroidPartFrame[1]).toBeCloseTo(1.5, 6)
			expect(chamber.centroidPartFrame[2]).toBeCloseTo(2, 6)
		}
		expect(base.report.cavities[0]!.centroidPartFrame[0]).toBeCloseTo(
			rotated.report.cavities[0]!.centroidPartFrame[0],
			6
		)
		expect(base.report.cavities[0]!.centroidPartFrame[1]).toBeCloseTo(
			rotated.report.cavities[0]!.centroidPartFrame[1],
			6
		)
		expect(base.report.cavities[0]!.centroidPartFrame[2]).toBeCloseTo(
			rotated.report.cavities[0]!.centroidPartFrame[2],
			6
		)
	})

	it('handles mirrored build frames with negative handedness', async () => {
		const shell = twoChamberShell()
		const mirrored = frameBase({ z: [0, 0, 1], xHint: [1, 0, 0] }).mirror('x')
		const result = await drainCavities(shell, {
			buildFrame: mirrored,
			diagnostics: 'silent',
		})
		expect(result.ok).toBe(true)
		expect(result.status).toBe('drained')
		expect(result.report.buildFrame.handedness).toBe(-1)
		expect(result.report.cavities).toHaveLength(2)
		for (const chamber of result.report.cavities) {
			expect(chamber.drain?.locationBuildFrame[2]).toBeCloseTo(-4, 3)
			expect(chamber.vent?.locationBuildFrame[2]).toBeCloseTo(4, 3)
			expect(chamber.drain?.directionBuildFrame).toEqual([0, 0, -1])
			expect(chamber.vent?.directionBuildFrame).toEqual([0, 0, 1])
		}
		const stats = analyzeGeometry(result.mesh, { diagnostics: 'silent' })
		expect(stats.isWatertight).toBe(true)
		expect(stats.isManifold).toBe(true)
		expect(stats.isConsistentOrientation).toBe(true)
		expect(stats.signedVolume).toBeGreaterThan(0)
	})

	it('resolves materialId wall guidance and enforces maxWallMm per evaluation', async () => {
		const thin = twoChamberShell(1)
		const pla = await drainCavities(thin, {
			materialId: 'pla',
			diagnostics: 'silent',
		})
		expect(pla.report.measurements.minWallMm).toBe(0.8)
		expect(pla.ok).toBe(true)
		const abs = await drainCavities(thin, {
			materialId: 'abs',
			diagnostics: 'silent',
		})
		expect(abs.report.measurements.minWallMm).toBe(1.2)
		expect(abs.ok).toBe(false)
		expect(abs.status).toBe('trapped')
		expect(abs.mesh).toBe(thin)
		for (const chamber of abs.report.cavities) {
			expect(chamber.rejectionReasons).toContain('drain:wall-limit')
			expect(chamber.rejectionReasons).toContain('vent:wall-limit')
		}
		expect(() => drainCavities(thin, { materialId: 'unobtainium', diagnostics: 'silent' })).toThrow(
			/unknown material/
		)

		const normal = twoChamberShell()
		const looseMax = await drainCavities(normal, {
			maxWallMm: 2.5,
			diagnostics: 'silent',
		})
		expect(looseMax.ok).toBe(true)
		expect(looseMax.report.measurements.maxWallMm).toBe(2.5)
		const tightMax = await drainCavities(normal, {
			maxWallMm: 1.5,
			diagnostics: 'silent',
		})
		expect(tightMax.ok).toBe(false)
		expect(tightMax.status).toBe('trapped')
		expect(tightMax.mesh).toBe(normal)
		expect(tightMax.report.measurements.maxWallMm).toBe(1.5)
		for (const chamber of tightMax.report.cavities) {
			expect(chamber.rejectionReasons).toContain('drain:wall-limit')
			expect(chamber.rejectionReasons).toContain('vent:wall-limit')
		}
	})

	it('matches plane forbidden surfaces with default tolerance in a non-identity part frame', async () => {
		const shell = twoChamberShell()
		const partFrame = frameBase({ origin: [10, 0, 0], z: [0, 1, 0], xHint: [1, 0, 0] })
		// Input top plane z=6 maps to part point [-10,-6,0], normal [0,-1,0].
		// Offset by 7e-5 mm: inside the documented default max(1e-4, diagonal×1e-6)
		// tolerance but outside the previous tighter max(1e-6, diagonal×1e-6).
		const blocked = await drainCavities(shell, {
			partFrame,
			forbiddenSurfaces: [
				{
					id: 'top-mating-face',
					normal: [0, -1, 0],
					point: [-10, -6 - 7e-5, 0],
				},
			],
			diagnostics: 'silent',
		})
		expect(blocked.ok).toBe(false)
		expect(blocked.status).toBe('trapped')
		expect(blocked.mesh).toBe(shell)
		for (const chamber of blocked.report.trappedChambers) {
			expect(chamber.rejectionReasons).toContain('vent:forbidden-surface')
			expect(chamber.rejectionReasons).not.toContain('drain:forbidden-surface')
		}
	})

	it('retains the source and reports both chambers as trapped when only one chamber is blocked', async () => {
		const shell = partiallyThinTwoChamberShell()
		const before = faceSignature(shell)
		const outcome = await withDiagnostics(async () =>
			drainCavities(shell, { minWallMm: 1, diagnostics: 'auto' })
		)
		const result = await outcome.value
		expect(result.ok).toBe(false)
		expect(result.status).toBe('trapped')
		expect(result.mesh).toBe(shell)
		expect(faceSignature(shell)).toBe(before)
		expect(result.report.sourceRetained).toBe(true)
		expect(result.report.measurements.drainedCavityCount).toBe(0)
		expect(result.report.measurements.trappedCavityCount).toBe(2)
		expect(result.report.measurements.openingCount).toBe(0)
		expect(result.report.openings).toHaveLength(0)
		expect(result.report.trappedChambers).toHaveLength(2)
		expect(result.report.residualPockets).toHaveLength(2)
		for (const chamber of result.report.chambers) {
			expect(chamber.status).toBe('trapped')
			expect(chamber.openings).toHaveLength(0)
			expect(chamber.drain).toBeUndefined()
			expect(chamber.vent).toBeUndefined()
		}
		const chamber1 = result.report.chambers.find((c) => c.id === 'chamber-1')!
		const chamber2 = result.report.chambers.find((c) => c.id === 'chamber-2')!
		expect(chamber2.rejectionReasons).toContain('vent:wall-limit')
		expect(chamber1.trappedReason).toMatch(/source-retained/)
		expect(chamber1.trappedReason).toMatch(/chamber-2/)
		const warnings = outcome.diagnostics.filter(
			(entry) =>
				entry.severity === 'warning' &&
				entry.source === 'cavity-drainage' &&
				entry.code === 'cavity-trapped'
		)
		expect(warnings).toHaveLength(2)
		expect(warnings.map((entry) => entry.details?.chamberId).sort()).toEqual([
			'chamber-1',
			'chamber-2',
		])
	})

	it('accepts the options-only overload, aliases, and validates malformed inputs', async () => {
		const shell = twoChamberShell()
		const result = await drainCavities({ mesh: shell, diagnostics: 'silent' })
		expect(result.ok).toBe(true)
		expect(ensureCavityDrainage).toBe(drainCavities)
		expect(cavityDrainage).toBe(drainCavities)

		const solid = box({ radius: v3(10, 10, 5) })
		expect(() => drainCavities(solid, { drainDiameterMm: 0 })).toThrow(/drainDiameterMm/)
		expect(() => drainCavities(solid, { segments: 2 })).toThrow(/segments/)
		expect(() => drainCavities(solid, { minWallMm: -1 })).toThrow(/minWallMm/)
		expect(() => drainCavities(solid, { minWallMm: 2, maxWallMm: 1 })).toThrow(/maxWallMm/)
		expect(() => drainCavities(solid, { forbiddenFaces: [-1] })).toThrow(/forbiddenFaces/)
		expect(() => drainCavities(solid, { forbiddenFaces: [9999] })).toThrow(/out of range/)
		expect(() =>
			drainCavities(solid, {
				forbiddenSurfaces: [{ id: 'bad', normal: [0, 0, 1] }],
			})
		).toThrow(/both normal and point/)
		expect(() => drainCavities({} as AMesh)).toThrow(/faces and vectors/)
		const open = new MeshBase({
			faces: [[0, 1, 2]],
			vectors: [v3(0, 0, 0), v3(1, 0, 0), v3(0, 1, 0)],
		})
		expect(() => drainCavities(open)).toThrow(/closed manifold solid/)
	})
})
