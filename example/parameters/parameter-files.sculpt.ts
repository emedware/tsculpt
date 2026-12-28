import { type Decimal, box, union, v3 } from 'tsculpt'

// Parameter-files demo (add-parameter-files): one shared 'Rod diameter'
// label drives the pin and socket, while 'Show pin' stays exclusive to the
// socket. Save Rod diameter 19 + Show pin true in the viewer (or use the
// matching rack.yaml / rack.json beside this file) and compile either form:
//
//   tsculpt compile example/parameters/parameter-files.sculpt.ts \
//     --params-file example/parameters/rack.yaml -e socket -o socket.stl
//   tsculpt compile example/parameters/parameter-files.sculpt.ts \
//     --params-file example/parameters/rack.json -e socket -o socket.stl
//
// Selecting `pin` receives the diameter without 'Show pin'; switching back
// to `socket` restores it. An inline --params override wins over the file:
//
//   ... --params-file rack.yaml --params '{"Rod diameter":20}'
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
	const pinRadius = rodDiameter / 2
	const socketRadius = pinRadius + 3
	return box({
		radius: v3(socketRadius, socketRadius, socketRadius),
		center: v3(20, 0, showPin ? 40 : socketRadius),
	})
}

export default function assembly({
	'Rod diameter': diameter = 18 as Decimal<10, 30>,
	'Show pin': showPin = false as boolean,
} = {}) {
	const socketMesh = socket({ 'Rod diameter': diameter, 'Show pin': showPin })
	const pinMesh = pin({ 'Rod diameter': diameter })
	return union(socketMesh, pinMesh)
}
