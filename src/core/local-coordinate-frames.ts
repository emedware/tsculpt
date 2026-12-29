import { markComputedMethod } from './computed/decorators'
import { copyMeshSelectionMetadata } from './selection-metadata'
import { Vector3 } from './types/bunches'
import { AMesh, MeshBase } from './types/mesh'

/** A finite 3D vector supplied as a `Vector3`, a `[x, y, z]` tuple, or `{x, y, z}`. */
export type Vec3Input =
	| Vector3
	| readonly [number, number, number]
	| { x: number; y: number; z: number }

/**
 * Options for {@link LocalFrameBase} / `frame({ origin, z, xHint })`.
 * `origin` defaults to `(0, 0, 0)` and `z` to `(0, 0, 1)`.
 * Without `xHint`, the X axis is derived from the least-aligned world
 * basis axis (XYZ tie order, see below).
 */
export interface FrameOptions {
	origin?: Vec3Input
	z?: Vec3Input
	xHint?: Vec3Input
}

type V3 = readonly number[]

const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const dot = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const cross = (a: V3, b: V3): V3 => [
	a[1] * b[2] - a[2] * b[1],
	a[2] * b[0] - a[0] * b[2],
	a[0] * b[1] - a[1] * b[0],
]
const len = (a: V3): number => Math.hypot(a[0], a[1], a[2])

function components(value: unknown, label: string): [number, number, number] {
	const raw = Array.isArray(value)
		? [value[0], value[1], value[2]]
		: [(value as { x?: number })?.x, (value as { y?: number })?.y, (value as { z?: number })?.z]
	if (!raw || raw.length !== 3 || !raw.every((c) => typeof c === 'number' && Number.isFinite(c)))
		throw new Error(`${label} must have finite components`)
	// Reject wrong-length tuples (e.g. [1, 2] or [1, 2, 3, 4]).
	if (Array.isArray(value) && (value as readonly unknown[]).length !== 3)
		throw new Error(`${label} must have finite components`)
	return raw as [number, number, number]
}

function normalize(v: V3, label: string): [number, number, number] {
	const scale = Math.max(Math.abs(v[0]), Math.abs(v[1]), Math.abs(v[2]))
	if (scale === 0 || !Number.isFinite(scale)) throw new Error(`${label} must be a non-zero vector`)
	const scaled: V3 = [v[0] / scale, v[1] / scale, v[2] / scale]
	const l = Math.hypot(scaled[0], scaled[1], scaled[2])
	if (!(l > 0) || !Number.isFinite(l)) throw new Error(`${label} must be a non-zero vector`)
	return [scaled[0] / l, scaled[1] / l, scaled[2] / l]
}

const toVector3 = (v: V3): Vector3 => new Vector3(v[0], v[1], v[2])

function reflectVector(v: V3, n: V3, origin: V3): [number, number, number] {
	const d = dot(sub(v, origin), n)
	return [v[0] - 2 * d * n[0], v[1] - 2 * d * n[1], v[2] - 2 * d * n[2]]
}

/**
 * An orthonormal local coordinate frame: a point maps to
 * `origin + x·xAxis + y·yAxis + z·zAxis`.
 *
 * Construct with `frame({ origin, z, xHint })` (or `new LocalFrameBase(...)`):
 * `z` is normalized, `xHint` is projected onto the plane perpendicular to
 * `z` and normalized to form the X axis, and `Y = Z × X` (right-handed,
 * determinant `+1`). Without `xHint`, the X axis is derived from the
 * world basis axis least aligned with `z` (smallest `|axis · ẑ|`, ties
 * broken in XYZ order), projected onto the plane perpendicular to `z`.
 * Zero/non-finite axes and a hint parallel to `z` throw errors naming
 * the offending input; no frame is produced.
 *
 * `handedness` is the sign of the basis determinant (`+1` for a plain
 * frame, `-1` after an odd number of mirrors/compositions with a
 * mirrored frame) and is carried through `compose`/`inverse`/`mirror`.
 * `place(mesh)` swaps each face's winding exactly once when the
 * determinant is negative, so closed solids keep positive volume.
 */
export class LocalFrameBase {
	readonly origin: Vector3
	readonly xAxis: Vector3
	readonly yAxis: Vector3
	readonly zAxis: Vector3
	/** Sign of the basis determinant: `1` (right-handed) or `-1` (mirrored). */
	readonly handedness: 1 | -1
	/** Same value as `handedness` (the basis is orthonormal, so |det| = 1). */
	readonly determinant: 1 | -1

	constructor(options: FrameOptions = {}) {
		if (!options || typeof options !== 'object' || Array.isArray(options))
			throw new Error('frame: options must be an object { origin, z, xHint }')
		const origin: [number, number, number] =
			options.origin === undefined ? [0, 0, 0] : components(options.origin, 'frame origin')
		const zRaw: [number, number, number] =
			options.z === undefined ? [0, 0, 1] : components(options.z, 'frame z')
		if (len(zRaw) === 0) throw new Error('frame z must be a non-zero vector')
		const z = normalize(zRaw, 'frame z')

		let x: [number, number, number]
		if (options.xHint !== undefined) {
			const hintRaw = components(options.xHint, 'frame xHint')
			if (len(hintRaw) === 0) throw new Error('frame xHint must be a non-zero vector')
			const hint = normalize(hintRaw, 'frame xHint')
			const d = dot(hint, z)
			const projected: V3 = [hint[0] - d * z[0], hint[1] - d * z[1], hint[2] - d * z[2]]
			const projectedLen = len(projected)
			if (!(projectedLen > 1e-12)) throw new Error('frame xHint must not be parallel to z')
			x = [projected[0] / projectedLen, projected[1] / projectedLen, projected[2] / projectedLen]
		} else {
			// Least-aligned world basis axis, XYZ tie order.
			const bases: [number, number, number][] = [
				[1, 0, 0],
				[0, 1, 0],
				[0, 0, 1],
			]
			let best = bases[0]
			let bestDot = Math.abs(dot(bases[0], z))
			for (let i = 1; i < bases.length; i++) {
				const d = Math.abs(dot(bases[i], z))
				if (d < bestDot) {
					bestDot = d
					best = bases[i]
				}
			}
			const d = dot(best, z)
			const projected: V3 = [best[0] - d * z[0], best[1] - d * z[1], best[2] - d * z[2]]
			const projectedLen = len(projected)
			// The least-aligned axis is never parallel to z, so this cannot
			// trigger for a unit z; guard anyway.
			if (!(projectedLen > 1e-12)) throw new Error('frame: could not derive an X axis from z')
			x = [projected[0] / projectedLen, projected[1] / projectedLen, projected[2] / projectedLen]
		}
		if (![...origin, ...x, ...z].every(Number.isFinite))
			throw new Error('frame origin, z and xHint must have finite components')
		this.origin = toVector3(origin)
		this.xAxis = toVector3(x)
		this.zAxis = toVector3(z)
		this.yAxis = toVector3(cross(z, x))
		this.handedness = 1
		this.determinant = 1
	}

	/** Build a frame directly from orthonormal axes (internal compositions/mirrors). */
	private static fromAxes(origin: V3, x: V3, y: V3, z: V3): LocalFrameBase {
		const det = dot(x, cross(y, z))
		if (!(Math.abs(det) > 0) || !Number.isFinite(det))
			throw new Error('frame: axes must be orthonormal (zero determinant)')
		const frame = Object.create(LocalFrameBase.prototype) as LocalFrameBase
		const handedness = det > 0 ? 1 : -1
		Object.defineProperties(frame, {
			origin: { value: toVector3(origin), enumerable: true },
			xAxis: { value: toVector3(x), enumerable: true },
			yAxis: { value: toVector3(y), enumerable: true },
			zAxis: { value: toVector3(z), enumerable: true },
			handedness: { value: handedness, enumerable: true },
			determinant: { value: handedness, enumerable: true },
		})
		return frame
	}

	/** Map a local point to this frame's parent/world coordinates: `origin + R·p`. */
	point(p: Vec3Input): Vector3 {
		const v = components(p, 'frame point')
		return toVector3([
			this.origin[0] + v[0] * this.xAxis[0] + v[1] * this.yAxis[0] + v[2] * this.zAxis[0],
			this.origin[1] + v[0] * this.xAxis[1] + v[1] * this.yAxis[1] + v[2] * this.zAxis[1],
			this.origin[2] + v[0] * this.xAxis[2] + v[1] * this.yAxis[2] + v[2] * this.zAxis[2],
		])
	}

	/** Map a local direction to parent/world coordinates (`R·d`, no translation). */
	direction(d: Vec3Input): Vector3 {
		const v = components(d, 'frame direction')
		return toVector3([
			v[0] * this.xAxis[0] + v[1] * this.yAxis[0] + v[2] * this.zAxis[0],
			v[0] * this.xAxis[1] + v[1] * this.yAxis[1] + v[2] * this.zAxis[1],
			v[0] * this.xAxis[2] + v[1] * this.yAxis[2] + v[2] * this.zAxis[2],
		])
	}

	/**
	 * The inverse frame: `inverse.point(frame.point(p))` is `p` and
	 * `frame.point(inverse.point(q))` is `q`. Handedness is preserved.
	 */
	inverse(): LocalFrameBase {
		const x: V3 = [this.xAxis[0], this.yAxis[0], this.zAxis[0]]
		const y: V3 = [this.xAxis[1], this.yAxis[1], this.zAxis[1]]
		const z: V3 = [this.xAxis[2], this.yAxis[2], this.zAxis[2]]
		const o = this.origin
		const origin: V3 = [-dot(this.xAxis, o), -dot(this.yAxis, o), -dot(this.zAxis, o)]
		return LocalFrameBase.fromAxes(origin, x, y, z)
	}

	/**
	 * Compose frames: `this.compose(other)` applies `other` first, then
	 * `this` — `this.compose(other).point(p) === this.point(other.point(p))`.
	 * Handednesses multiply.
	 */
	compose(other: LocalFrameBase): LocalFrameBase {
		if (!(other instanceof LocalFrameBase))
			throw new Error('frame compose: other must be a frame (from frame({...}))')
		return LocalFrameBase.fromAxes(
			this.point(other.origin),
			this.direction(other.xAxis),
			this.direction(other.yAxis),
			this.direction(other.zAxis)
		)
	}

	/**
	 * Mirror this frame, flipping handedness:
	 * - `mirror()` / `mirror('x' | 'y' | 'z')` negates that local axis
	 *   (default `'x'`), i.e. reflects placements across the local plane
	 *   spanned by the other two axes through this frame's origin.
	 * - `mirror(normal, origin?)` reflects the frame across the plane
	 *   through `origin` (default `(0, 0, 0)`) with the given `normal`
	 *   (in parent/world coordinates): axes and origin are reflected, so
	 *   `mirror(n, o).place(m)` is `m` placed by this frame and then
	 *   reflected across that plane.
	 *
	 * Mirroring twice with the same arguments restores the original frame.
	 */
	mirror(normalOrAxis?: Vec3Input | 'x' | 'y' | 'z', origin?: Vec3Input): LocalFrameBase {
		if (normalOrAxis === undefined || typeof normalOrAxis === 'string') {
			const axis = normalOrAxis ?? 'x'
			if (origin !== undefined)
				throw new Error('frame mirror: origin is only valid with a mirror normal')
			if (axis !== 'x' && axis !== 'y' && axis !== 'z')
				throw new Error(`frame mirror axis must be 'x', 'y' or 'z' (got ${String(axis)})`)
			const negate = (v: V3): V3 => [-v[0], -v[1], -v[2]]
			return LocalFrameBase.fromAxes(
				this.origin,
				axis === 'x' ? negate(this.xAxis) : this.xAxis,
				axis === 'y' ? negate(this.yAxis) : this.yAxis,
				axis === 'z' ? negate(this.zAxis) : this.zAxis
			)
		}
		const nRaw = components(normalOrAxis, 'frame mirror normal')
		if (len(nRaw) === 0) throw new Error('frame mirror normal must be a non-zero vector')
		const n = normalize(nRaw, 'frame mirror normal')
		const o: [number, number, number] =
			origin === undefined ? [0, 0, 0] : components(origin, 'frame mirror origin')
		return LocalFrameBase.fromAxes(
			reflectVector(this.origin, n, o),
			reflectVector(this.xAxis, n, [0, 0, 0]),
			reflectVector(this.yAxis, n, [0, 0, 0]),
			reflectVector(this.zAxis, n, [0, 0, 0])
		)
	}

	/**
	 * Place `mesh` into this frame's parent/world coordinates. Each
	 * unique source vertex is transformed exactly once; when the
	 * determinant is negative each face's winding is swapped exactly
	 * once, so closed solids keep their orientation and positive volume.
	 * The source mesh is never mutated, and invalid input (non-finite
	 * vertices, out-of-range face indices) throws before any geometry
	 * is produced.
	 */
	place(mesh: AMesh): MeshBase {
		if (
			!mesh ||
			typeof mesh !== 'object' ||
			!Array.isArray(mesh.vectors) ||
			!Array.isArray(mesh.faces)
		)
			throw new Error('frame place: mesh must be a Mesh with vectors and faces')
		// Snapshot the unique vertices once and validate everything
		// before building anything, so a failure leaves no partial result
		// and never touches the source buffers.
		const sourceVectors = mesh.vectors.map((v) => components(v, 'frame place vertex'))
		const sourceFaces = mesh.faces.map((face, i) => {
			if (
				!face ||
				face.length !== 3 ||
				!face.every(
					(idx: number) => Number.isInteger(idx) && idx >= 0 && idx < sourceVectors.length
				)
			)
				throw new Error(`frame place: mesh face ${i} has an invalid index`)
			return face
		})
		const vectors = sourceVectors.map((v) => this.point(v))
		const flip = this.handedness < 0
		const faces = sourceFaces.map((face) =>
			flip
				? ([face[0], face[2], face[1]] as [number, number, number])
				: ([face[0], face[1], face[2]] as [number, number, number])
		)
		const result = MeshBase.preservingTopology(faces, vectors)
		copyMeshSelectionMetadata(
			mesh,
			result,
			{
				operation: 'place',
				origin: [this.origin[0], this.origin[1], this.origin[2]],
				z: [this.zAxis[0], this.zAxis[1], this.zAxis[2]],
				xHint: [this.xAxis[0], this.xAxis[1], this.xAxis[2]],
			},
			(point) => {
				const mapped = this.point(point)
				return [mapped[0], mapped[1], mapped[2]]
			},
			flip
		)
		return result
	}
}

markComputedMethod(LocalFrameBase.prototype, 'point', { returns: 'value' })
markComputedMethod(LocalFrameBase.prototype, 'direction', { returns: 'value' })
markComputedMethod(LocalFrameBase.prototype, 'inverse', { returns: 'self' })
markComputedMethod(LocalFrameBase.prototype, 'compose', { returns: 'self' })
markComputedMethod(LocalFrameBase.prototype, 'mirror', { returns: 'self' })
markComputedMethod(LocalFrameBase.prototype, 'place')

/** Direct (non-computed) `frame({ origin, z, xHint })` constructor. */
export function frameBase(options: FrameOptions = {}): LocalFrameBase {
	return new LocalFrameBase(options)
}
