import { type Decimal, box, cylinder, mesh, union, v3 } from 'tsculpt'

// Simple plate with one cylinder hole — minimal reproduction of mesh difference
// Try reducing segments (6, 8, 12, 16, 32) to see where the problem starts

export default function plateWithHole({
	'Plate width': w = 80 as Decimal<10, 300>,
	'Plate height': h = 60 as Decimal<10, 300>,
	'Plate depth': d = 3 as Decimal<1, 20>,
	'Hole radius': holeR = 10 as Decimal<1, 30>,
	'Hole segments': segments = 32 as Decimal<4, 128>,
	'Hole distance': holeDist = 20 as Decimal<2, 50>, // mm from each border
} = {}) {
	const plate = box({ radius: v3(w / 2, h / 2, d / 2) })
	const hole = cylinder({ radius: holeR, height: d + 0.1, segments })
	//const holes = union(hole.translate(v3(-holeDist, 0, 0)), hole.translate(v3(holeDist, 0, 0)))

	return mesh`${plate} - ${hole}`
}
