import { type AMesh, type Decimal, box, info, note, union, v3 } from 'tsculpt'
import { captiveMechanism } from 'tsculpt/manufacturing'

// Captive-mechanisms demo (add-captive-mechanisms). Left to right: a
// print-in-place hinge swept through 90 degrees, a headed captive pin rotating
// in a collar, and a C-channel slider with retention lips, a first-layer
// expansion override and a sacrificial support left under a lip. The hinge
// reports whether the pin stays captive and the leaves stay separate across
// the full arc; the slider reports the first-layer fusion layers and the
// trapped support's location and blocked removal path, with warning mode
// recording both findings for the viewer diagnostics without failing the
// build. Controls are demo-local model parameters with safe ranges; every
// boundary value still builds valid geometry and a report.
// Runnable example: `example/manufacturing/print-in-place.sculpt.ts`.
export default async function printInPlace({
	'Hinge leaf gap': leafGap = 0.4 as Decimal<0.3, 0.8>,
	'Slider travel': travel = 10 as Decimal<6, 14>,
	'First-layer expansion': expansion = 0.15 as Decimal<0.05, 0.2>,
} = {}) {
	note`
		## Expected behaviour

		Expect first-layer fusion and trapped support warnings in **Status**. The slider deliberately expands its first layer into the rail gap and leaves a sacrificial support block under a retention lip.
	`
	const hinge = captiveMechanism({
		kind: 'hinge',
		id: 'hinge',
		frame: { origin: [0, 0, 8] },
		leafGap,
		clearance: 0.2,
		segments: 24,
		gapSamples: 9,
		diagnostics: 'silent',
	})
	const captive = captiveMechanism({
		kind: 'captive',
		id: 'captive-pin',
		frame: { origin: [28, 0, 8] },
		clearance: 0.15,
		segments: 24,
		diagnostics: 'silent',
	})
	const trappedSupport = await box({
		radius: v3(1, 2, 1),
		center: v3(67, 0, 3.5),
	}).compute()
	const slider = captiveMechanism({
		kind: 'slider',
		id: 'slider',
		frame: { origin: [60, 0, 0] },
		clearance: 0.15,
		carriageLength: 10,
		travel,
		floorThickness: 0.05,
		layerHeight: 0.2,
		firstLayerHeight: 0.5,
		compensation: { firstLayerExpansionMm: expansion },
		supports: [{ id: 'sacrificial-support', mesh: trappedSupport }],
		removalDirection: [0, 0, 1],
		removalDistance: 20,
		diagnostics: 'warn',
	})
	const hm = hinge.report.measurements
	info(
		`hinge: ${hinge.report.travel.status}, pin captive=${hm.pinCaptive}, leaves separate=${hm.leavesSeparate}, leaf gap ${hm.leafSeparationMm!.toFixed(2)} mm, ${hinge.report.gapSweep.length} gap samples over 0..90 deg, min gap ${hinge.report.travel.minimumGapMm!.toFixed(3)} mm`
	)
	info(
		`captive pin: ${captive.report.travel.status}, pin captive=${captive.report.measurements.pinCaptive}, min gap ${captive.report.travel.minimumGapMm!.toFixed(3)} mm`
	)
	const sm = slider.report.measurements
	info(
		`slider: ${slider.report.travel.status}, travel ${sm.travel.from.toFixed(0)}..${sm.travel.to.toFixed(2)} mm, carriage ${sm.carriageLengthMm!.toFixed(2)} x ${sm.carriageWidthMm!.toFixed(2)} mm, min gap ${slider.report.travel.minimumGapMm!.toFixed(3)} mm`
	)
	info(
		`slider first layer: ${slider.report.firstLayer.message}${slider.report.firstLayer.fused ? ` (layers ${slider.report.firstLayer.potentialFusionLayers.join(', ')})` : ''}`
	)
	const support = slider.report.supports[0]!
	info(
		`slider support ${support.id}: ${support.status}${support.trapped ? ` at [${support.location.min.map((v) => v.toFixed(2)).join(', ')}]-[${support.location.max.map((v) => v.toFixed(2)).join(', ')}], blocked by ${support.obstructions[0]?.obstacleId ?? 'obstacle'} along +Z ${support.removalPath.distanceMm} mm` : ''}`
	)
	const parts: AMesh[] = [
		...hinge.bodies.map((body) => body.mesh),
		...captive.bodies.map((body) => body.mesh),
		...slider.bodies.map((body) => body.mesh),
		trappedSupport,
	]
	return union(parts[0]!, ...parts.slice(1))
}
