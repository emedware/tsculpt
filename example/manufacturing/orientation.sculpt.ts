import {
	type AMesh,
	type Decimal,
	box,
	cylinder,
	info,
	linearExtrude,
	note,
	subtract,
	union,
	v3,
} from 'tsculpt'
import {
	analyzeBuildOrientation,
	generateBuildSupports,
	selfSupportingHoleProfile,
} from 'tsculpt/manufacturing'

// Build-orientation demo (add-build-orientation). A bracket plate with a
// horizontal bore is compared lying flat (hole horizontal: bed contact plus a
// bridge/overhang span under the bore) and on edge (hole vertical: smaller
// bed contact but no support span). The bore surface is a protected fit
// surface, so the flat orientation flags the support conflict before adding
// geometry; removable support bodies are generated separately, and a
// self-supporting teardrop hole profile is shown in its own coupon block.
// Controls are demo-local model parameters with safe ranges; every boundary
// value still builds valid geometry and a report.
// Runnable example: `example/manufacturing/orientation.sculpt.ts`.
export default async function buildOrientation({
	'Hole diameter': holeDiameter = 4 as Decimal<2, 6>,
	'Plate thickness': plateThickness = 10 as Decimal<8, 12>,
} = {}) {
	note`
		## Expected behaviour

		Expect a support conflict warning in **Status** for the flat orientation: the horizontal bore is a protected fit surface and the support columns planned under its ceiling would block it before any geometry is added. The report compares bed contact, overhangs, bridge spans, unsupported islands and affected mating faces, and the on-edge orientation avoids the support span. Detachable support bodies remain separate from the source, and the teardrop hole profile is a self-supporting option shown in a separate coupon.
	`
	const plateHalf = 10
	const base = await box({
		radius: v3(plateHalf, plateHalf, plateThickness / 2),
		center: v3(0, 0, plateThickness / 2),
	}).compute()
	const cutterBase = await cylinder({
		radius: holeDiameter / 2,
		height: plateHalf * 3,
		segments: 24,
	}).compute()
	const cutter = cutterBase.rotateY(Math.PI / 2).translate(v3(0, 0, plateThickness / 2))
	const bracket = await subtract(base, cutter).compute()

	const orientations = [
		{
			id: 'flat',
			label: 'Flat (hole horizontal)',
			buildDirection: [0, 0, 1] as [number, number, number],
		},
		{
			id: 'on-edge',
			label: 'On edge (hole vertical)',
			buildDirection: [1, 0, 0] as [number, number, number],
		},
	]
	const matingFaces = [
		{
			id: 'bore-ceiling',
			normal: [0, 0, -1] as [number, number, number],
			point: [0, 0, plateThickness / 2 + holeDiameter / 2] as [number, number, number],
		},
	]
	const analysis = analyzeBuildOrientation(bracket, {
		orientations,
		matingFaces,
		diagnostics: 'warn',
	})
	for (const orientation of analysis.orientations) {
		info(
			`orientation ${orientation.id}: bed contact ${orientation.bedContactAreaMm2.toFixed(2)} mm² (${(orientation.bedContactFraction * 100).toFixed(1)}%), overhang ${orientation.overhangAreaMm2.toFixed(2)} mm², ${orientation.bridgeSpans.length} bridge span(s), ${orientation.unsupportedIslands.length} island(s), ${orientation.affectedMatingFaces.length} affected mating face(s), ${orientation.conflicts.length} conflict(s)`
		)
	}
	info(`best orientation: ${analysis.bestOrientationId ?? 'n/a'} - ${analysis.message}`)

	const supports = generateBuildSupports(bracket, {
		orientations,
		orientation: 'flat',
		diagnostics: 'silent',
	})
	info(
		`supports: ${supports.status}, ${supports.supports.length} detachable body(ies), ${supports.report.support.columnCount} column(s), ${supports.report.support.volumeMm3.toFixed(2)} mm³; ${supports.message}`
	)

	const profile = selfSupportingHoleProfile({ diameter: holeDiameter, overhangAngleDeg: 45 })
	info(
		`self-supporting hole: teardrop profile for Ø${holeDiameter.toFixed(2)} mm with ${profile[0]?.polygon?.array.length ?? 0} vertices at a 45° overhang limit`
	)
	const plug = await linearExtrude(profile, { height: plateThickness }).compute()
	const coupon = await box({
		radius: v3(holeDiameter * 1.4, holeDiameter * 1.4, plateThickness / 2),
		center: v3(32, 0, plateThickness / 2),
	}).compute()
	const selfSupportingBlock = await subtract(coupon, plug.translate(v3(32, 0, 0))).compute()

	const parts: AMesh[] = [
		bracket,
		...supports.supports.map((body) => body.mesh.translate(v3(-28, 0, 0))),
		selfSupportingBlock,
	]
	return await union(parts[0]!, ...parts.slice(1)).compute()
}
