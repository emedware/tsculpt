import { type Decimal, extrudeToTarget, planarFace, square, v3 } from 'tsculpt'

const PROFILE_SIZE = 10
const REFERENCE_HALF = 2.5

function inclinedReference(height: number, tiltDegrees: number) {
	const slope = Math.tan((tiltDegrees * Math.PI) / 180)
	const planeZ = (x: number) => height + slope * x
	return planarFace({
		outer: [
			v3(-REFERENCE_HALF, -REFERENCE_HALF, planeZ(-REFERENCE_HALF)),
			v3(REFERENCE_HALF, -REFERENCE_HALF, planeZ(REFERENCE_HALF)),
			v3(REFERENCE_HALF, REFERENCE_HALF, planeZ(REFERENCE_HALF)),
			v3(-REFERENCE_HALF, REFERENCE_HALF, planeZ(-REFERENCE_HALF)),
		],
		normal: v3(-slope, 0, 1),
	})
}

async function extrude(
	mode: 'face' | 'height',
	height: number,
	tiltDegrees: number,
	setback: number
) {
	const profile = square({ size: PROFILE_SIZE })
	const result =
		mode === 'face'
			? await (async () => {
					const owner = inclinedReference(height, tiltDegrees)
					// A small inclined plate is selected only to define its infinite
					// supporting plane; the cap follows that plane beyond the plate.
					const selection = owner.select('inclined reference', {
						kind: 'face',
						predicate: (face) => face.normal[2] > 0.5,
					})
					return extrudeToTarget(profile, {
						owner,
						selection,
						offset: -setback,
					}).compute()
				})()
			: await extrudeToTarget(profile, { height, offset: -setback }).compute()
	if (!result.report.ok || !result.mesh) throw new Error(result.report.message)
	console.warn(
		`extrude: ${result.report.triangles} triangles, offset ${result.report.offset}, ` +
			`volume ${result.report.volume.toFixed(1)}`
	)
	return result.mesh
}

// Target-extrusion demo (add-target-extrusion). A square profile rises from
// z = 0 to the infinite supporting plane of a small inclined reference face.
// `Setback` is signed along +Z: positive stops short, zero meets the plane and
// negative extends beyond it.
export default async function extrudeToFace({
	'Reference height': height = 12 as Decimal<6, 20>,
	'Tilt (degrees)': tiltDegrees = 8 as Decimal<0, 20>,
	Setback: setback = 2 as Decimal<-4, 4>,
} = {}) {
	return extrude('face', height, tiltDegrees, setback)
}

// The same profile extruded to a horizontal world-Z reference height.
export async function horizontal({
	'Reference height': height = 12 as Decimal<6, 20>,
	Setback: setback = 2 as Decimal<-4, 4>,
} = {}) {
	return extrude('height', height, 0, setback)
}
