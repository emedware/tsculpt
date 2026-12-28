import { type Decimal, box, union, v3 } from 'tsculpt'

// Parameter-files demo: save Rod diameter 19 and Show pin true in the viewer
// (or supply the matching rack.yaml / rack.json beside the example), then
// compile the socket with --params-file. Selecting `pin` receives the
// diameter without 'Show pin'; switching back restores it. The JSON
// equivalent produces identical geometry, and an inline --params override
// wins over the file. See ../../example/parameters/parameter-files.sculpt.ts
// for the runnable CLI commands.
export function pin({
	'Rod diameter': diameter = 18 as Decimal<10, 30>,
} = {}) {
	const radius = diameter / 2
	return box({ radius: v3(radius, radius, 20), center: v3(-20, 0, 20) })
}

export function socket({
	'Rod diameter': rodDiameter = 18 as Decimal<10, 30>,
	'Show pin': showPin = false as boolean,
} = {}) {
	const socketRadius = rodDiameter / 2 + 3
	return box({
		radius: v3(socketRadius, socketRadius, socketRadius),
		center: v3(20, 0, showPin ? 40 : socketRadius),
	})
}

export default function assembly({
	'Rod diameter': diameter = 18 as Decimal<10, 30>,
	'Show pin': showPin = false as boolean,
} = {}) {
	return union(
		socket({ 'Rod diameter': diameter, 'Show pin': showPin }),
		pin({ 'Rod diameter': diameter })
	)
}
