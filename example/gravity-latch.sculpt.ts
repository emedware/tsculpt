/** Adjust the plate dimensions, hole spacing and axle size to fit the latch. */
import { type Decimal, box, cylinder, mesh, union, v3 } from 'tsculpt'

export default function backPlate({
	// @group Plate
	/** Width */ width = 80 as Decimal<10, 300>, // mm
	/** Height */ height = 60 as Decimal<10, 300>, // mm
	/** Thickness */ thickness = 3 as Decimal<1, 20>, // mm
	// @group > Holes
	/** Hole distance */ holeDist = 10 as Decimal<2, 50>, // mm from each border
	/** Hole radius */ holeR = 2 as Decimal<0.5, 10>, // mm
	// @group Axle
	/** Axle radius */ axleR = 4 as Decimal<1, 15>, // mm
	/** Axle height */ axleH = 15 as Decimal<2, 50>, // mm — how far it sticks out
} = {}) {
	// Rectangular plate
	const plate = box({ radius: v3(width / 2, height / 2, thickness / 2) })

	// 4 screw holes — each holeDist mm from the nearest borders
	const hole = cylinder({ radius: holeR, height: thickness + 0.1 })
	const hx = width / 2 - holeDist
	const hy = height / 2 - holeDist
	const holes = union(
		hole.translate(v3(-hx, -hy, 0)),
		hole.translate(v3(hx, -hy, 0)),
		hole.translate(v3(-hx, hy, 0)),
		hole.translate(v3(hx, hy, 0))
	)

	// Axle pin sticking out from the center
	const axle = cylinder({
		radius: axleR,
		height: axleH,
		center: v3(0, 0, thickness / 2 + axleH / 2), // flush with front face, protrudes forward
	})

	return mesh`(${plate} - ${holes}) | ${axle}`
}
