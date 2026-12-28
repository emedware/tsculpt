import { type Decimal, box, v3 } from 'tsculpt'

// Multi-hole mounting plate (80 x 60 x 6): a tapered blind socket, a
// counterbored through hole, a countersunk through hole and a plain
// through hole, all cut in one batch on the top face (z = 3) along -Z.
export default function mountingPlate({
	'Bore diameter': bore = 8 as Decimal<4, 12>,
	'Blind depth': blindDepth = 4 as Decimal<2, 5>,
} = {}) {
	return box({ radius: v3(40, 30, 3) }).holes([
		// Blind tapered socket: Ø bore narrowing to the end diameter at the stop.
		{
			origin: v3(-28, -14, 3),
			z: v3(0, 0, -1),
			diameter: bore + 4,
			endDiameter: bore + 3,
			depth: blindDepth,
		},
		// Through hole with a flat-bottomed counterbore for a socket head.
		{
			origin: v3(-28, 14, 3),
			z: v3(0, 0, -1),
			diameter: bore,
			through: true,
			counterbore: { diameter: bore + 6, depth: 2 },
		},
		// Through hole with a 90° countersink for a flat-head screw.
		{
			origin: v3(0, 14, 3),
			z: v3(0, 0, -1),
			diameter: bore,
			through: true,
			countersink: { diameter: bore + 6, angle: 90 },
		},
		// Plain through hole.
		{ origin: v3(28, 0, 3), z: v3(0, 0, -1), diameter: bore, through: true },
	])
}
