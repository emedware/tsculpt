/**
 * Set **Rod diameter** to 19 and enable **Show pin**. Switch to `pin` and back to
 * `socket` to see the shared diameter persist and the socket option return. The supplied
 * `rack.yaml` and `rack.json` produce the same geometry. Inline `--params` values
 * override file values.
 *
 * ```sh
 * tsculpt compile example/parameters/parameter-files.sculpt.ts \
 *   --params-file example/parameters/rack.yaml -e socket -o socket.stl
 * tsculpt compile example/parameters/parameter-files.sculpt.ts \
 *   --params-file example/parameters/rack.json -e socket -o socket.stl
 * ```
 */
import { type Decimal, box, union, v3 } from 'tsculpt'

export function pin({
	/** Rod diameter */ rodDiameter = 18 as Decimal<10, 30>,
}: { rodDiameter?: number } = {}) {
	const radius = rodDiameter / 2
	return box({ radius: v3(radius, radius, 20), center: v3(-20, 0, 20) })
}

export function socket({
	/** Rod diameter */ rodDiameter = 18 as Decimal<10, 30>,
	/** Show pin */ showPin = false as boolean,
}: { rodDiameter?: number; showPin?: boolean } = {}) {
	const pinRadius = rodDiameter / 2
	const socketRadius = pinRadius + 3
	return box({
		radius: v3(socketRadius, socketRadius, socketRadius),
		center: v3(20, 0, showPin ? 40 : socketRadius),
	})
}

export default function assembly({
	/** Rod diameter */ rodDiameter = 18 as Decimal<10, 30>,
	/** Show pin */ showPin = false as boolean,
}: { rodDiameter?: number; showPin?: boolean } = {}) {
	const socketMesh = socket({ rodDiameter, showPin })
	const pinMesh = pin({ rodDiameter })
	return union(socketMesh, pinMesh)
}
