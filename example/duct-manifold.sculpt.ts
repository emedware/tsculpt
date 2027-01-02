/**
 * ## Duct manifold
 *
 * A square inlet splits into two angled square outlets with a uniform wall.
 * The inner bore is the outer section inset directly by the wall thickness.
 * The complete duct is one closed solid; the inspection export is a capped
 * half section for checking both flow paths and wall thickness. Public
 * analysis in tests and hosts verifies wall limits, drainage and clearance.
 */
import { type AMesh, type Computed, type Decimal, loftSolid, square, v2, v3 } from 'tsculpt'

interface Params {
	outletAngle: number
	sectionSize: number
	wall: number
	branchGap: number
}

function branchGeometry(p: Params) {
	if (!(p.branchGap >= 1))
		throw new Error(`Branch gap must be at least 1 mm (got ${p.branchGap} mm)`)
	const bore = p.sectionSize - 2 * p.wall
	if (!(bore > 0))
		throw new Error(`Wall thickness ${p.wall} leaves no bore for section ${p.sectionSize}`)
	const halfSep = p.sectionSize / 2 + p.branchGap / 2
	const a = (p.outletAngle * Math.PI) / 180
	const z = halfSep / Math.tan(a)
	return { bore, halfSep, z, branchGap: p.branchGap }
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
	return loftSolid([inlet, outlets], {
		events: [
			{ kind: 'split', pair: 0, from: 'inlet', to: ['left', 'right'] },
			{ kind: 'split', pair: 0, from: 'inlet-bore', to: ['left-bore', 'right-bore'] },
		],
	})
}

export function manifold({
	/** Outlet angle */ outletAngle = 25 as Decimal<15, 50>,
	/** Section size */ sectionSize = 24 as Decimal<16, 40>,
	/** Wall thickness */ wall = 3 as Decimal<1.5, 6>,
	/** Branch gap */ branchGap = 2 as Decimal<1, 8>,
} = {}): Computed<AMesh> {
	return buildDuct({ outletAngle, sectionSize, wall, branchGap })
}
export default manifold

export const duct = manifold
export const complete = manifold

export function inspection({
	/** Outlet angle */ outletAngle = 25 as Decimal<15, 50>,
	/** Section size */ sectionSize = 24 as Decimal<16, 40>,
	/** Wall thickness */ wall = 3 as Decimal<1.5, 6>,
	/** Branch gap */ branchGap = 2 as Decimal<1, 8>,
} = {}): Computed<AMesh> {
	return buildDuct({ outletAngle, sectionSize, wall, branchGap }).cutByPlane(
		v3(0, 1, 0),
		v3(0, 0, 0)
	)
}
export const section = inspection
export const cutaway = inspection
