import { type AMesh, type Decimal, box, info, note, union, v3 } from 'tsculpt'
import { splitToBuildVolume } from 'tsculpt/manufacturing'

// Build-volume splitting demo (add-build-volume-splitting). A 300 mm beam is
// fitted onto a smaller printer bed with opposing registration keys, radial
// assembly clearance and entry glue relief. Each piece is exported in its own
// individually oriented print transform, and the assembled part meshes are
// measured against the source; a protected-region probe then demonstrates the
// blocking constraint warning in the viewer diagnostics. Controls are
// demo-local model parameters with safe ranges; every boundary value still
// builds valid geometry and a report.
// Runnable example: `example/manufacturing/split.sculpt.ts`.
export default async function buildVolumeSplitting({
	'Beam length': beamLength = 300 as Decimal<120, 320>,
	'Bed size': bedSize = 200 as Decimal<160, 260>,
} = {}) {
	note`
		## Expected behaviour

		Expect a build-volume split warning in **Status** for the protected-region probe: every candidate cut plane crosses the protected mating region, so no pieces are emitted for that probe. The main beam splits into keyed pieces that each fit the bed after orientation, with the same assembly length, clearance and glue relief reported in the part frame.
	`
	const beam = await box({ radius: v3(beamLength / 2, 10, 10) }).compute()
	const result = splitToBuildVolume(beam, {
		buildVolumeMm: [bedSize, bedSize, bedSize],
		clearance: 0.2,
		axialClearanceMm: 0.2,
		glueReliefMm: 0.4,
		glueReliefDepthMm: 0.8,
		diagnostics: 'silent',
	})
	const m = result.report.measurements
	info(
		`build volume split: ${result.status}, ${result.pieces.length} piece(s), ${result.report.cutPlanes.length} cut(s), ${result.keys.length} key pair(s), clearance ${m.assemblyClearancePerSideMm.toFixed(3)} mm per side, glue relief ${m.glueReliefMm.toFixed(3)} mm × ${m.glueReliefDepthMm.toFixed(3)} mm, socket ${m.socketDiameterMm.toFixed(3)} mm × ${m.socketDepthMm.toFixed(3)} mm, max print extent ${m.maxPieceExtentPrintMm.map((v) => v.toFixed(2)).join('×')} mm`
	)
	const assembledVolume = result.pieces.reduce((sum, piece) => {
		const stats = piece.mesh.analyze({ diagnostics: 'silent' })
		return sum + stats.volume
	}, 0)
	const points = result.pieces.flatMap((piece) => piece.mesh.vectors)
	const minX = Math.min(...points.map((p) => p[0]))
	const maxX = Math.max(...points.map((p) => p[0]))
	info(
		`reassembled: length ${(maxX - minX).toFixed(2)} mm (source ${m.originalExtentBuildFrame[0].toFixed(2)} mm), volume ${assembledVolume.toFixed(2)} mm³ (source ${m.originalVolumeMm3.toFixed(2)} mm³)`
	)

	const probe = await box({ radius: v3(150, 10, 10) }).compute()
	const blocked = splitToBuildVolume(probe, {
		buildVolumeMm: [160, 40, 40],
		protectedRegions: [
			{
				id: 'beam-mating-region',
				min: [-150, -10, -10],
				max: [150, 10, 10],
			},
		],
		diagnostics: 'warn',
	})
	info(
		`blocked split probe: ${blocked.status}, ${blocked.report.constraints.length} constraint(s) — ${blocked.report.constraints.map((c) => c.id).join(', ')}`
	)

	const spacing = 24
	const pieces: AMesh[] = result.pieces.map((piece, index) =>
		piece.printMesh.translate(v3(0, index * spacing, 0))
	)
	return pieces.length === 1 ? pieces[0]! : await union(pieces[0]!, ...pieces.slice(1)).compute()
}
