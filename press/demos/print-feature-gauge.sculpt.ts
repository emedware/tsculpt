import { type AMesh, type Decimal, box, cylinder, info, note, subtract, union, v3 } from 'tsculpt'
import { analyzePrintFeatures } from 'tsculpt/manufacturing'

// Print-feature-analysis demo (add-print-feature-analysis). Left to right: a
// thin wall, a weak pin, a narrow slot, an embossed detail and an engraved
// pocket. The gauge is measured against one selected process profile; each
// feature size crosses the profile minima across its parameter range, and the
// sample resolution can make the narrow slot unresolved so the report asks for
// refinement. Warning mode records the findings for viewer diagnostics without
// failing the build. Every boundary value still builds valid geometry and a
// report.
export default async function printFeatureGauge({
	'Wall thickness': wallThickness = 0.6 as Decimal<0.4, 1.4>,
	'Pin diameter': pinDiameter = 0.7 as Decimal<0.4, 1.4>,
	'Slot width': slotWidth = 0.35 as Decimal<0.15, 0.9>,
	'Letter height': letterHeight = 0.35 as Decimal<0.15, 0.9>,
	'Sample resolution': sampleResolution = 0.1 as Decimal<0.05, 0.6>,
} = {}) {
	note`
		## Expected behaviour

		Expect print-feature findings in **Status**. The gauge deliberately places a thin wall, a weak pin, a narrow slot and a small raised/recessed letter near the profile minima; raising the sample resolution can make the narrow slot unresolved and request a finer resolution instead of guessing.
	`
	const profile = {
		name: 'fdm-gauge',
		minWallMm: 1,
		minPinMm: 1,
		minSlotMm: 0.5,
		minEmbossMm: 0.5,
		minEngraveMm: 0.5,
	}
	const wall = await box({
		radius: v3(2, 6, wallThickness / 2),
		center: v3(-32, 0, wallThickness / 2),
	}).compute()
	const pin = await cylinder({
		radius: pinDiameter / 2,
		height: 6,
		segments: 24,
		center: v3(-18, 0, 3),
	}).compute()
	const slotBase = await box({ radius: v3(5, 5, 2), center: v3(0, 0, 2) }).compute()
	const slotCutter = await box({
		radius: v3(slotWidth / 2, 6, 2.5),
		center: v3(0, 0, 3.5),
	}).compute()
	const slotted = await subtract(slotBase, slotCutter).compute()

	const embossBase = await box({ radius: v3(5, 5, 1), center: v3(20, 0, 1) }).compute()
	const embossTop = await box({
		radius: v3(1.5, 2.5, (letterHeight + 0.1) / 2),
		center: v3(20, 0, 1.9 + (letterHeight + 0.1) / 2),
	}).compute()
	const embossed = await union(embossBase, embossTop).compute()

	const engraveBase = await box({ radius: v3(5, 5, 1), center: v3(40, 0, 1) }).compute()
	const engraveCutter = await box({
		radius: v3(1.5, 2.5, (letterHeight + 1) / 2),
		center: v3(40, 0, (5 - letterHeight) / 2),
	}).compute()
	const engraved = await subtract(engraveBase, engraveCutter).compute()

	const parts: AMesh[] = [wall, pin, slotted, embossed, engraved]
	const gauge = await union(parts[0]!, ...parts.slice(1)).compute()
	const report = analyzePrintFeatures(gauge, {
		profile,
		resolutionMm: sampleResolution,
		diagnostics: 'warn',
	})
	const summary = report.findings
		.map(
			(finding) =>
				`${finding.kind} ${finding.measuredMm.toFixed(2)}/${finding.thresholdMm.toFixed(2)} mm${finding.status === 'unresolved' ? ` unresolved (refine to ${finding.requiredRefinementMm!.toFixed(2)} mm)` : ` deficit ${finding.deficitMm.toFixed(2)} mm`} at [${finding.location.map((v) => v.toFixed(1)).join(', ')}]`
		)
		.join('; ')
	info(
		`print features (${report.profileName}): ${report.measurements.length} measured, ${report.violations.length} below minimum, ${report.unresolved.length} unresolved${summary ? ` - ${summary}` : ''}`
	)
	return gauge
}
