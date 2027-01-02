/**
 * Follow the openings through successive loft sections to see where each passage
 * branches or ends.
 */
import { type Decimal, loftSolid, square, v2, v3 } from 'tsculpt'

const sq = (size: number, cx = 0, cy = 0) => square({ size, center: v2(cx, cy) })

/**
 * A square inlet splits into two outlets. Loop IDs keep each outer wall paired with its
 * bore.
 */
export default function branchingDuct({
	/** Outlet offset */ offset = 5 as Decimal<4.5, 6.5>,
	/** Bore size */ bore = 2 as Decimal<1, 3>,
} = {}) {
	const inlet = {
		contour: sq(16),
		loopId: 'inlet',
		origin: v3(0, 0, 0),
		xAxis: v3(1, 0, 0),
		yAxis: v3(0, 1, 0),
		holes: { 'inlet-bore': { contour: sq(4) } },
	}
	const outlets = {
		loops: {
			left: { contour: sq(8, -offset, 0) },
			'left-bore': {
				role: 'hole' as const,
				parent: 'left',
				contour: sq(bore, -offset, 0),
			},
			right: { contour: sq(8, offset, 0) },
			'right-bore': {
				role: 'hole' as const,
				parent: 'right',
				contour: sq(bore, offset, 0),
			},
		},
		origin: v3(0, 0, 4),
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

const slab = (z: number, holes: Record<string, { contour: ReturnType<typeof sq> }> = {}) => ({
	contour: sq(20),
	origin: v3(0, 0, z),
	xAxis: v3(1, 0, 0),
	yAxis: v3(0, 1, 0),
	holes,
})

/** The first cavity ends before the second begins. A solid partition separates them. */
export function sealedPassage({ /** Cavity diameter */ diameter = 4 as Decimal<2, 6> } = {}) {
	return loftSolid(
		[
			slab(0),
			slab(4, { a: { contour: sq(diameter, -5, 0) } }),
			slab(8, { a: { contour: sq(diameter, -5, 0) } }),
			slab(12),
			slab(16, { b: { contour: sq(diameter, 5, 0) } }),
			slab(20, { b: { contour: sq(diameter, 5, 0) } }),
			slab(24),
		],
		{
			events: [
				{ kind: 'hole-start', pair: 0, loop: 'a' },
				{ kind: 'hole-stop', pair: 2, loop: 'a' },
				{ kind: 'hole-start', pair: 3, loop: 'b' },
				{ kind: 'hole-stop', pair: 5, loop: 'b' },
			],
		}
	)
}
