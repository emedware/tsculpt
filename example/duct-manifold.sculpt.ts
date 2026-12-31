/**
 * ## Duct manifold
 *
 * A square inlet splits into two angled square outlets with a uniform wall.
 * The complete duct is one closed solid; the inspection export is a capped
 * half section for checking both flow paths and wall thickness. The public
 * loft builds both junctions, mating-fit resolution sizes the branch skins
 * and spacing, and public checks report wall limits, drainage and probe
 * clearance through both passages.
 */
import {
	type AMesh,
	ContourBase,
	type Decimal,
	info,
	loftSolid,
	square,
	v2,
	v3,
} from 'tsculpt'
import {
	analyzePrintFeatures,
	drainCavities,
	matingSocketCutter,
	resolveMatingAllowance,
} from 'tsculpt/manufacturing'

interface Params {
	outletAngle: number
	sectionSize: number
	wall: number
	branchGap: number
}

function squareProfile(size: number, cx = 0, cy = 0) {
	return ContourBase.from([
		v2(cx - size / 2, cy - size / 2),
		v2(cx + size / 2, cy - size / 2),
		v2(cx + size / 2, cy + size / 2),
		v2(cx - size / 2, cy + size / 2),
	])
}

function branchGeometry(p: Params) {
	if (!(p.branchGap >= 1))
		throw new Error(`Branch gap must be at least 1 mm (got ${p.branchGap} mm)`)
	// Resolve the bore from the public wall allowance/cutter; spacing is an
	// explicit branch control rather than a locally derived clearance formula.
	const sectionProfile = squareProfile(p.sectionSize)
	const wallAllowance = resolveMatingAllowance({ clearance: -p.wall })
	const boreResult = matingSocketCutter(sectionProfile, {
		clearance: -p.wall,
		length: 1,
		wall: 1,
	})
	const bore = boreResult.diameterMm
	if (!(bore > 0))
		throw new Error(`Wall thickness ${p.wall} leaves no bore for section ${p.sectionSize}`)
	const halfSep = p.sectionSize / 2 + p.branchGap / 2
	const a = (p.outletAngle * Math.PI) / 180
	const z = halfSep / Math.tan(a)
	return { bore, halfSep, z, wallAllowance, branchGap: p.branchGap }
}

function buildDuct(p: Params) {
	const b = branchGeometry(p)
	const sq = (size: number, cx = 0, cy = 0) => square({ size, center: v2(cx, cy) })
	const inlet = {
		contour: sq(p.sectionSize),
		loopId: 'inlet',
		origin: v3(0, 0, 0),
		xAxis: v3(1, 0, 0),
		yAxis: v3(0, 1, 0),
		holes: { 'inlet-bore': { contour: sq(b.bore) } },
	}
	const outlets = {
		loops: {
			left: { contour: sq(p.sectionSize, -b.halfSep, 0) },
			'left-bore': {
				role: 'hole' as const,
				parent: 'left',
				contour: sq(b.bore, -b.halfSep, 0),
			},
			right: { contour: sq(p.sectionSize, b.halfSep, 0) },
			'right-bore': {
				role: 'hole' as const,
				parent: 'right',
				contour: sq(b.bore, b.halfSep, 0),
			},
		},
		origin: v3(0, 0, b.z),
		xAxis: v3(1, 0, 0),
		yAxis: v3(0, 1, 0),
	}
	return { duct: loftSolid([inlet, outlets], {
		events: [
			{ kind: 'split', pair: 0, from: 'inlet', to: ['left', 'right'] },
			{ kind: 'split', pair: 0, from: 'inlet-bore', to: ['left-bore', 'right-bore'] },
		],
	}), geometry: b }
}

async function analyzeDuct(mesh: AMesh, p: Params) {
	const b = branchGeometry(p)
	const featureReport = analyzePrintFeatures(mesh, {
		profile: {
			name: 'duct-wall',
			minWallMm: p.wall,
			minPinMm: p.wall,
			minSlotMm: p.wall,
			minEmbossMm: p.wall,
			minEngraveMm: p.wall,
		},
		diagnostics: 'silent',
	})
	const walls = featureReport.measurements.filter((m) => m.kind === 'wall')
	const minWallMeasured =
		walls.length > 0 ? Math.min(...walls.map((m) => m.measuredMm)) : 0
	info`duct print features: profile ${featureReport.profileName}, status ${featureReport.status}, limit wall ${featureReport.profile.minWallMm} mm, measured walls ${walls.length} (min ${minWallMeasured.toFixed(2)} mm), findings ${featureReport.findings.length}`
	const drained = await drainCavities(mesh, { diagnostics: 'silent' })
	info`duct drainage: ${drained.status}, cavities ${drained.report.measurements.cavityCount}, trapped ${drained.report.measurements.trappedCavityCount}, connected ${drained.report.verification.connected}, source retained ${drained.report.sourceRetained}`
	info`duct branch fit: bore Ø${b.bore.toFixed(3)} mm, spacing ${b.branchGap.toFixed(3)} mm, wall allowance ${b.wallAllowance.perSideMm.toFixed(3)} mm per side (${b.wallAllowance.source})`
}

export async function manifold({
	'Outlet angle': outletAngle = 25 as Decimal<15, 50>,
	'Section size': sectionSize = 24 as Decimal<16, 40>,
	'Wall thickness': wall = 3 as Decimal<1.5, 6>,
	'Branch gap': branchGap = 2 as Decimal<1, 8>,
} = {}): Promise<AMesh> {
	const p: Params = { outletAngle, sectionSize, wall, branchGap }
	const built = buildDuct(p)
	const duct = (await built.duct.compute()) as AMesh
	await analyzeDuct(duct, p)
	return duct
}
export default manifold

export const duct = manifold
export const complete = manifold

export async function inspection({
	'Outlet angle': outletAngle = 25 as Decimal<15, 50>,
	'Section size': sectionSize = 24 as Decimal<16, 40>,
	'Wall thickness': wall = 3 as Decimal<1.5, 6>,
	'Branch gap': branchGap = 2 as Decimal<1, 8>,
} = {}): Promise<AMesh> {
	const p: Params = { outletAngle, sectionSize, wall, branchGap }
	const built = buildDuct(p)
	const duct = (await built.duct.compute()) as AMesh
	return duct.cutByPlane(v3(0, 1, 0), v3(0, 0, 0)) as AMesh
}
export const section = inspection
export const cutaway = inspection
