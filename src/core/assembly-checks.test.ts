import { describe, expect, it } from 'vitest'
import { checkAssemblyPath } from './assembly-checks'
import { box } from './geometries'
import { frameBase } from './local-coordinate-frames'
import { v3 } from './types/builders'
import { Mesh } from './types/mesh'

function block(half: [number, number, number], center: [number, number, number] = [0, 0, 0]) {
	return box({
		radius: v3(half[0], half[1], half[2]),
		center: v3(center[0], center[1], center[2]),
	})
}

function combineMeshes(a: ReturnType<typeof block>, b: ReturnType<typeof block>) {
	const offset = a.vectors.length
	const faces = [
		...a.faces,
		...b.faces.map(
			(face) =>
				[face[0]! + offset, face[1]! + offset, face[2]! + offset] as [number, number, number]
		),
	]
	return new Mesh(faces, [...a.vectors, ...b.vectors])
}

describe('assembly checks along paths', () => {
	it('finds a rib that only collides halfway while both endpoints clear', () => {
		// Pin (4x4x4) slides from x=-6 to x=+6 past a 2x2x2 rib at the origin.
		// At both endpoints the pin clears the rib by 3 mm; around t=0.5 the rib
		// sits inside the pin, one millimetre below the pin's Y/Z faces.
		const pin = block([2, 2, 2])
		const rib = block([1, 1, 1])
		const report = checkAssemblyPath({
			moving: { id: 'pin', mesh: pin },
			obstacles: [{ id: 'rib', mesh: rib }],
			path: { kind: 'slide', from: v3(-6, 0, 0), to: v3(6, 0, 0) },
			samples: 4,
			minPoseSpacing: 0.05,
			nearContact: 0.5,
		})
		expect(report.ok).toBe(false)
		expect(report.status).toBe('collision')
		expect(report.pathKind).toBe('translation')
		expect(report.minimumGap).not.toBeNull()
		expect(report.minimumGap!.obstacleId).toBe('rib')
		// The deepest interference is a plateau around the middle; report a
		// pose inside that intermediate plateau.
		expect(report.minimumGap!.poseT).toBeGreaterThan(0.25)
		expect(report.minimumGap!.poseT).toBeLessThan(0.75)
		expect(report.minimumGap!.pose.translation![0]).toBeGreaterThan(-6)
		expect(report.minimumGap!.pose.translation![0]).toBeLessThan(6)
		// Negative signed separation: the gap is an interference depth.
		expect(report.minimumGap!.measuredGapMm).toBeLessThan(-1)
		expect(report.minimumGap!.measuredGapMm).toBeGreaterThan(-2.1)
		expect(report.minimumGapMm).toBe(report.minimumGap!.measuredGapMm)
		expect(report.minimumGap!.classification).toBe('collision')
		expect(report.minimumGap!.witness.movingPartFrame).toHaveLength(3)
		expect(report.minimumGap!.witness.fixedPartFrame).toHaveLength(3)
		expect(report.collisions.length).toBeGreaterThan(0)
		expect(report.collisions.every((c) => c.obstacleId === 'rib')).toBe(true)
		expect(report.unresolvedIntervals).toEqual([])
		expect(report.sampling.samples).toBeGreaterThan(5)
		expect(report.poseSpacing).toBeGreaterThan(0)
		expect(report.poseSpacing).toBeLessThanOrEqual(1 / 4)
		expect(report.uncertaintyMm).toBeGreaterThan(0)
		expect(report.message).toContain('collision')
		expect(report.message).toContain('rib')
	})

	it('marks a near-contact interval unresolved when the sampling budget runs out', () => {
		// 2x2x2 pin stops 0.1 mm short of a 2x2x2 obstacle; samples=2 gives
		// three initial poses (budget 3) so refining the final near-contact
		// interval cannot run. The path is not declared clear.
		const pin = block([1, 1, 1])
		const wall = block([1, 1, 1])
		const report = checkAssemblyPath({
			moving: { id: 'pin', mesh: pin },
			obstacles: [{ id: 'wall', mesh: wall }],
			path: { kind: 'slide', from: v3(-4, 0, 0), to: v3(-2.1, 0, 0) },
			samples: 2,
			samplingBudget: 3,
			nearContact: 0.5,
			minPoseSpacing: 0.01,
		})
		expect(report.ok).toBe(false)
		expect(report.status).toBe('unresolved')
		expect(report.unresolvedIntervals.length).toBeGreaterThan(0)
		expect(report.unresolvedIntervals[0]!.reason).toBe('sampling-budget')
		expect(report.unresolvedIntervals[0]!.toT).toBeCloseTo(1, 9)
		expect(report.unresolvedIntervals[0]!.obstacleIds).toContain('wall')
		expect(report.sampling.evaluations).toBe(3)
		expect(report.sampling.budget).toBe(3)
		expect(report.collisions).toEqual([])
		// Near contact is real positive gap, not a collision.
		expect(report.minimumGapMm).toBeGreaterThan(0)
		expect(report.message).toContain('unresolved')
	})

	it('resolves a positive near-contact gap with sufficient sampling budget', () => {
		const report = checkAssemblyPath({
			moving: { mesh: block([1, 1, 1]) },
			obstacles: [{ id: 'wall', mesh: block([1, 1, 1]) }],
			path: { kind: 'slide', from: v3(-4, 0, 0), to: v3(-2.1, 0, 0) },
			samples: 4,
			nearContact: 0.25,
			minPoseSpacing: 0.01,
		})
		expect(report.sampling.evaluations).toBeGreaterThan(5)
		expect(report.minimumGapMm).toBeCloseTo(0.1, 6)
		expect(report.status).toBe('clear')
		expect(report.ok).toBe(true)
		expect(report.unresolvedIntervals).toEqual([])
	})

	it('detects interference along a rotation path', () => {
		// A bar along X rotates from 0 to 180 degrees about Z; a post near +Y
		// is hit only around 90 degrees.
		const bar = block([3, 0.5, 0.5])
		const post = block([1, 0.5, 1], [0, 3, 0])
		const report = checkAssemblyPath({
			moving: { id: 'bar', mesh: bar },
			obstacles: [{ id: 'post', mesh: post }],
			path: { kind: 'rotate', axis: v3(0, 0, 1), fromAngle: 0, toAngle: Math.PI },
			samples: 4,
			minPoseSpacing: 0.02,
			nearContact: 0.5,
		})
		expect(report.status).toBe('collision')
		expect(report.pathKind).toBe('rotation')
		expect(report.minimumGap!.obstacleId).toBe('post')
		expect(report.minimumGap!.pose.kind).toBe('rotation')
		expect(report.minimumGap!.pose.angleRadians).toBeGreaterThan(0)
		expect(report.minimumGap!.pose.angleRadians).toBeLessThan(Math.PI)
		expect(report.minimumGap!.measuredGapMm).toBeLessThan(-0.4)
	})

	it('keeps solid overlap depth when a vertex lies on a boundary surface', () => {
		// The post touches/crosses the bar surface at a vertex; boundary
		// containment must not collapse the depth before solid overlap runs.
		const bar = block([200, 1, 1])
		const post = block([0.8, 1, 0.8], [0, 200, 0])
		const report = checkAssemblyPath({
			moving: { id: 'bar', mesh: bar },
			obstacles: [{ id: 'post', mesh: post }],
			path: { kind: 'rotate', axis: v3(0, 0, 1), fromAngle: 0, toAngle: Math.PI },
			samples: 9,
		})
		expect(report.status).toBe('collision')
		expect(report.minimumGap!.obstacleId).toBe('post')
		expect(report.minimumGap!.measuredGapMm).toBeCloseTo(-1, 2)
	})

	it('keeps depth and witnesses local to the deepest colliding pair', () => {
		const bar = block([3, 0.5, 0.5])
		const right = block([0.5, 3, 0.5], [3.45, 0, 0])
		for (const x of [-3.45, -3.3]) {
			const left = block([0.5, 3, 0.5], [x, 0, 0])
			const posts = combineMeshes(right, left)
			for (const [moving, fixed] of [
				[bar, posts],
				[posts, bar],
			] as const) {
				const report = checkAssemblyPath({
					moving: { mesh: moving },
					obstacles: [{ mesh: fixed }],
					path: { kind: 'slide', from: v3(0, 0, 0), to: v3(0, 0, 0) },
					samples: 1,
				})
				expect(report.minimumGapMm).toBeCloseTo(-(3.5 + x), 6)
				if (x === -3.3) expect(report.minimumGap!.witness.fixedBuildFrame[0]).toBeLessThan(0)
			}
		}
	})

	it('projects only colliding components for interference depth', () => {
		// A disjoint far component must not inflate the depth of the 0.05 mm
		// overlap between the moving bar and the obstacle's main component.
		const moving = block([3, 0.5, 0.5])
		const main = block([0.5, 3, 0.5], [3.45, 0, 0])
		const far = block([0.5, 0.5, 0.5], [-100, 0, 0])
		const options = {
			moving: { id: 'bar', mesh: moving },
			path: { kind: 'slide' as const, from: v3(0, 0, 0), to: v3(0, 0, 0) },
			samples: 1,
		}
		const single = checkAssemblyPath({
			...options,
			obstacles: [{ id: 'obstacle', mesh: main }],
		})
		const combined = checkAssemblyPath({
			...options,
			obstacles: [{ id: 'obstacle', mesh: combineMeshes(main, far) }],
		})
		expect(single.status).toBe('collision')
		expect(combined.status).toBe('collision')
		expect(single.minimumGapMm).toBeCloseTo(-0.05, 3)
		expect(combined.minimumGapMm).toBeCloseTo(-0.05, 3)
	})

	it('separates intentional press-fit interference from an unrelated obstruction at a tolerance extreme', () => {
		// A 2x2x2 pin with ±0.3 mm tolerance sits 0.2 mm from a hub and an
		// obstruction along X and Y at nominal; at the max tolerance extreme
		// both overlap. Only the hub is a declared press zone.
		const pin = block([1, 1, 1])
		const hub = block([1, 1, 1], [2.2, 0, 0])
		const obstruction = block([1, 1, 1], [0, 2.2, 0])
		const report = checkAssemblyPath({
			moving: { id: 'pin', mesh: pin, tolerance: 0.3 },
			obstacles: [
				{
					id: 'hub',
					mesh: hub,
					tolerance: 0.3,
					pressZones: [{ id: 'bore', label: 'press bore', min: [-4, -4, -4], max: [5, 4, 4] }],
				},
				{ id: 'obstruction', mesh: obstruction, tolerance: 0.3 },
			],
			path: { kind: 'slide', from: v3(0, 0, 0), to: v3(0.05, 0, 0) },
			samples: 2,
			minPoseSpacing: 0.05,
			nearContact: 0.1,
		})
		expect(report.toleranceExtremes).toEqual(['min', 'nominal', 'max'])
		expect(report.status).toBe('collision')
		// At max tolerance both obstacles overlap; the report keeps them apart.
		const hubContacts = report.intentionalInterferences.filter((c) => c.obstacleId === 'hub')
		const obstructionContacts = report.collisions.filter((c) => c.obstacleId === 'obstruction')
		expect(hubContacts.length).toBeGreaterThan(0)
		expect(obstructionContacts.length).toBeGreaterThan(0)
		expect(hubContacts.every((c) => c.toleranceExtreme === 'max')).toBe(true)
		expect(obstructionContacts.every((c) => c.toleranceExtreme === 'max')).toBe(true)
		expect(hubContacts.some((c) => c.zoneId === 'bore' && c.zoneLabel === 'press bore')).toBe(true)
		expect(report.collisions.some((c) => c.obstacleId === 'hub')).toBe(false)
		expect(report.intentionalInterferences.some((c) => c.obstacleId === 'obstruction')).toBe(false)
		const hubReport = report.obstacles.find((o) => o.id === 'hub')!
		const obstructionReport = report.obstacles.find((o) => o.id === 'obstruction')!
		expect(hubReport.status).toBe('intentional')
		expect(obstructionReport.status).toBe('collision')
		expect(hubReport.intentionalInterferences).toBeGreaterThan(0)
		expect(obstructionReport.collisions).toBeGreaterThan(0)
	})

	it('treats a whole pressFit obstacle as intentional interference', () => {
		const pin = block([1, 1, 1])
		const socket = block([1, 1, 1], [1.5, 0, 0])
		const report = checkAssemblyPath({
			moving: { id: 'pin', mesh: pin },
			obstacles: [{ id: 'socket', mesh: socket, pressFit: { id: 'press', label: 'socket press' } }],
			path: { kind: 'slide', from: v3(0, 0, 0), to: v3(0, 0, 0) },
			samples: 1,
		})
		expect(report.ok).toBe(true)
		expect(report.status).toBe('clear')
		expect(report.collisions).toEqual([])
		expect(report.intentionalInterferences.length).toBeGreaterThan(0)
		expect(report.intentionalInterferences[0]!.zoneId).toBe('press')
		expect(report.intentionalInterferences[0]!.zoneLabel).toBe('socket press')
	})

	it('does not miss a narrow mid-path obstruction between coarse samples', () => {
		// Default sampling: the 1x1x1 pin slides -100..100 and a 0.01 mm thin
		// obstacle sits at x=-96.875 (collision near t=0.0156, far from both
		// endpoints). Refinement must keep subdividing swept-overlap intervals
		// instead of stopping after one midpoint evaluation.
		const pin = block([0.5, 0.5, 0.5])
		const sliver = block([0.005, 0.5, 0.5], [-96.875, 0, 0])
		const report = checkAssemblyPath({
			moving: { id: 'pin', mesh: pin },
			obstacles: [{ id: 'sliver', mesh: sliver }],
			path: { kind: 'slide', from: v3(-100, 0, 0), to: v3(100, 0, 0) },
		})
		expect(report.ok).toBe(false)
		expect(report.status).toBe('collision')
		expect(report.minimumGap).not.toBeNull()
		expect(report.minimumGap!.obstacleId).toBe('sliver')
		expect(report.minimumGap!.poseT).toBeGreaterThan(0.01)
		expect(report.minimumGap!.poseT).toBeLessThan(0.02)
		expect(report.minimumGap!.measuredGapMm).toBeLessThan(-0.001)
		expect(report.collisions.some((c) => c.obstacleId === 'sliver')).toBe(true)
		expect(report.sampling.samples).toBeGreaterThan(17)
	})

	it('reports resolution-limit unresolved intervals instead of declaring clear', () => {
		// Same thin obstacle shifted so its collision window is narrower than
		// the default minPoseSpacing grid: all sampled poses are clear, but a
		// conservative swept overlap remains at the resolution limit.
		const pin = block([0.5, 0.5, 0.5])
		const sliver = block([0.005, 0.5, 0.5], [-97.5, 0, 0])
		const report = checkAssemblyPath({
			moving: { id: 'pin', mesh: pin },
			obstacles: [{ id: 'sliver', mesh: sliver }],
			path: { kind: 'slide', from: v3(-100, 0, 0), to: v3(100, 0, 0) },
		})
		expect(report.ok).toBe(false)
		expect(report.status).toBe('unresolved')
		expect(report.collisions).toEqual([])
		expect(report.unresolvedIntervals.length).toBeGreaterThan(0)
		expect(report.unresolvedIntervals.some((u) => u.obstacleIds.includes('sliver'))).toBe(true)
		expect(report.unresolvedIntervals.every((u) => u.reason === 'sampling-resolution')).toBe(true)
		expect(report.minimumGapMm).toBeGreaterThan(0)
		expect(report.message).toContain('unresolved')
		expect(report.message).toContain('sampling resolution')
	})

	it('preserves sliver uncertainty despite collisions elsewhere or at the same leaf', () => {
		for (const x of [0, -97.5]) {
			const report = checkAssemblyPath({
				moving: { mesh: block([0.5, 0.5, 0.5]) },
				obstacles: [
					{ id: 'sliver', mesh: block([0.005, 0.5, 0.5], [-97.5, 0, 0]) },
					{ id: 'wall', mesh: block([0.5, 2, 2], [x, 0, 0]) },
					{ id: 'near', mesh: block([1, 0.5, 0.5], [-97.5, 1.1, 0]) },
				],
				path: { kind: 'slide', from: v3(-100, 0, 0), to: v3(100, 0, 0) },
			})
			expect(report.status).toBe('collision')
			expect(report.obstacles.map((o) => o.status)).toEqual(['unresolved', 'collision', 'clear'])
			expect(report.obstacles[0]!.unresolvedIntervals).toBeGreaterThan(0)
			const leaf = report.unresolvedIntervals.find((u) => u.fromT < 0.0125 && u.toT > 0.0125)
			expect(leaf?.reason).toBe('sampling-resolution')
			expect(leaf?.obstacleIds).toEqual(['sliver'])
		}
	})

	it('reports rotation resolution-limit unresolved intervals between samples', () => {
		// A tiny post sits at 89.375 degrees, between the refined dyadic
		// rotation samples of 88.75 and 90 degrees; the collision window is
		// narrower than minPoseSpacing, so the leaf interval stays unresolved.
		const alignment = (89.375 * Math.PI) / 180
		const radius = 190
		const bar = block([200, 1, 1])
		const post = block(
			[0.02, 0.02, 0.02],
			[radius * Math.cos(alignment), radius * Math.sin(alignment), 0]
		)
		const report = checkAssemblyPath({
			moving: { id: 'bar', mesh: bar },
			obstacles: [{ id: 'post', mesh: post }],
			path: { kind: 'rotate', axis: v3(0, 0, 1), fromAngle: 0, toAngle: Math.PI },
			samples: 9,
		})
		expect(report.ok).toBe(false)
		expect(report.status).toBe('unresolved')
		expect(report.collisions).toEqual([])
		expect(report.unresolvedIntervals.some((u) => u.obstacleIds.includes('post'))).toBe(true)
		expect(report.unresolvedIntervals.every((u) => u.reason === 'sampling-resolution')).toBe(true)
	})

	it('detects an arc collision between rotation samples', () => {
		// samples=9 samples angles 0, 20, ... 180 degrees; the post at +Y is
		// hit at 90 degrees between the 80 and 100 degree samples. Endpoint
		// AABBs alone do not contain the intermediate arc.
		const bar = block([200, 1, 1])
		const post = block([1, 1, 1], [0, 200, 0])
		const report = checkAssemblyPath({
			moving: { id: 'bar', mesh: bar },
			obstacles: [{ id: 'post', mesh: post }],
			path: { kind: 'rotate', axis: v3(0, 0, 1), fromAngle: 0, toAngle: Math.PI },
			samples: 9,
		})
		expect(report.ok).toBe(false)
		expect(report.status).toBe('collision')
		expect(report.minimumGap?.obstacleId).toBe('post')
		const angle = report.minimumGap!.pose.angleRadians!
		expect(angle).toBeGreaterThan(Math.PI / 2 - 0.2)
		expect(angle).toBeLessThan(Math.PI / 2 + 0.2)
		expect(report.minimumGap!.measuredGapMm).toBeCloseTo(-1, 2)
	})

	it('measures interference depth for solids that cross without vertex containment', () => {
		// Horizontal and vertical bars cross at the origin with a 1 mm cube of
		// overlap; neither solid has a vertex inside the other.
		const horizontal = block([3, 0.5, 0.5])
		const vertical = block([0.5, 3, 0.5])
		const report = checkAssemblyPath({
			moving: { id: 'horizontal', mesh: horizontal },
			obstacles: [{ id: 'vertical', mesh: vertical }],
			path: { kind: 'slide', from: v3(0, 0, 0), to: v3(0, 0, 0) },
			samples: 1,
		})
		expect(report.status).toBe('collision')
		expect(report.minimumGap!.obstacleId).toBe('vertical')
		expect(report.minimumGap!.measuredGapMm).toBeCloseTo(-1, 3)
		expect(report.minimumGapMm).toBeLessThan(-0.9)
	})

	it('reports measurements in the part frame identically for a rotated build frame', () => {
		const pin = block([2, 2, 2])
		const rib = block([1, 1, 1])
		const base = checkAssemblyPath({
			moving: { id: 'pin', mesh: pin },
			obstacles: [{ id: 'rib', mesh: rib }],
			path: { kind: 'slide', from: v3(-6, 0, 0), to: v3(6, 0, 0) },
			samples: 4,
			minPoseSpacing: 0.05,
			nearContact: 0.5,
		})
		// Rotate the whole build frame +90 degrees about Z and pass the same
		// part frame placement; part-frame measurements stay invariant.
		const angle = Math.PI / 2
		const cos = Math.cos(angle)
		const sin = Math.sin(angle)
		const rotatePoint = (p: readonly [number, number, number]): [number, number, number] => [
			p[0] * cos - p[1] * sin,
			p[0] * sin + p[1] * cos,
			p[2],
		]
		const rotatedFrom = rotatePoint([-6, 0, 0])
		const rotatedTo = rotatePoint([6, 0, 0])
		const rotatedFrame = frameBase({ origin: [0, 0, 0], z: [0, 0, 1], xHint: [0, 1, 0] })
		const rotated = checkAssemblyPath({
			moving: { id: 'pin', mesh: pin.rotateZ(angle) },
			obstacles: [{ id: 'rib', mesh: rib.rotateZ(angle) }],
			path: {
				kind: 'slide',
				from: v3(rotatedFrom[0], rotatedFrom[1], rotatedFrom[2]),
				to: v3(rotatedTo[0], rotatedTo[1], rotatedTo[2]),
			},
			partFrame: rotatedFrame,
			samples: 4,
			minPoseSpacing: 0.05,
			nearContact: 0.5,
		})
		expect(rotated.status).toBe(base.status)
		expect(rotated.minimumGap!.obstacleId).toBe(base.minimumGap!.obstacleId)
		expect(rotated.minimumGap!.poseT).toBeCloseTo(base.minimumGap!.poseT, 6)
		expect(rotated.minimumGap!.measuredGapMm).toBeCloseTo(base.minimumGap!.measuredGapMm, 6)
		// Part-frame witnesses map back to the build-frame witnesses through
		// each evaluation's declared part frame (identity vs rotated).
		const identity = frameBase()
		for (const [contact, frame] of [
			[base.minimumGap!, identity],
			[rotated.minimumGap!, rotatedFrame],
		] as const) {
			const mappedMoving = frame.point(contact.witness.movingPartFrame)
			const mappedFixed = frame.point(contact.witness.fixedPartFrame)
			for (let i = 0; i < 3; i++) {
				expect(mappedMoving[i]).toBeCloseTo(contact.witness.movingBuildFrame[i]!, 5)
				expect(mappedFixed[i]).toBeCloseTo(contact.witness.fixedBuildFrame[i]!, 5)
			}
		}
		// The build-frame witnesses differ, as expected.
		expect(rotated.minimumGap!.witness.movingBuildFrame).not.toEqual(
			base.minimumGap!.witness.movingBuildFrame
		)
	})

	it('keeps each evaluation self-contained (no shared calibration or sampling state)', () => {
		const pin = block([2, 2, 2])
		const rib = block([1, 1, 1])
		const options = {
			moving: { id: 'pin', mesh: pin },
			obstacles: [{ id: 'rib', mesh: rib }],
			path: { kind: 'slide' as const, from: v3(-6, 0, 0), to: v3(6, 0, 0) },
			samples: 4,
			minPoseSpacing: 0.05,
			nearContact: 0.5,
		}
		const first = checkAssemblyPath(options)
		const second = checkAssemblyPath(options)
		expect(second.minimumGapMm).toBe(first.minimumGapMm)
		expect(second.sampling.evaluations).toBe(first.sampling.evaluations)
		expect(second.poseSpacing).toBe(first.poseSpacing)
	})

	it('rejects malformed options before building geometry', () => {
		const pin = block([1, 1, 1])
		const path = { kind: 'slide' as const, from: [0, 0, 0] as const, to: [1, 0, 0] as const }
		expect(() => checkAssemblyPath({ moving: { mesh: pin }, obstacles: [], path })).toThrow(
			/obstacles/
		)
		expect(() =>
			checkAssemblyPath({ moving: { mesh: pin }, obstacles: [{ mesh: pin }], path, samples: 0 })
		).toThrow(/samples/)
		expect(() =>
			checkAssemblyPath({
				moving: { mesh: pin, tolerance: -0.1 },
				obstacles: [{ mesh: pin }],
				path,
			})
		).toThrow(/tolerance/)
		expect(() =>
			checkAssemblyPath({
				moving: { mesh: pin },
				obstacles: [
					{ id: 'a', mesh: pin },
					{ id: 'a', mesh: pin },
				],
				path,
			})
		).toThrow(/duplicate obstacle id/)
		expect(() =>
			checkAssemblyPath({
				moving: { mesh: pin },
				obstacles: [{ mesh: pin }],
				path: { kind: 'rotate', axis: v3(0, 0, 0), fromAngle: 0, toAngle: 1 },
			})
		).toThrow(/axis/)
		expect(() =>
			checkAssemblyPath({
				moving: { mesh: pin },
				obstacles: [{ mesh: pin }],
				path,
				samples: 4,
				samplingBudget: 4,
			})
		).toThrow(/samplingBudget/)
		expect(() =>
			checkAssemblyPath({
				moving: { mesh: pin },
				obstacles: [{ mesh: pin, pressZones: [{ min: [1, 0, 0], max: [0, 1, 1] }] }],
				path,
			})
		).toThrow(/min must not exceed max/)
	})
})
