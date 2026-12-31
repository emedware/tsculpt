/**
 * Compare linear and rotational extrusion. Select a single solid to inspect the effect
 * of twist, scale or sweep angle.
 */
import { circle, linearExtrude, rotateExtrude, square, union, v2, v3 } from 'tsculpt'

const squareProfile = square({ size: 1 })

/** Extrude the unit square to a height of 2. */
export const extrudedBox = linearExtrude(squareProfile, {
	height: 2,
	center: true,
})

/** Twist the square by 90° from bottom to top. */
export const twistedPrism = linearExtrude(squareProfile, {
	height: 3,
	twist: Math.PI / 2, // 90 degree twist
	center: true,
})

/** The top is half as wide as the base. */
export const pyramid = linearExtrude(squareProfile, {
	height: 2,
	scale: 0.5, // Scale down to 50% at the top
	center: true,
})

/** The top retains 30% of the width and 80% of the depth. */
export const rectPyramid = linearExtrude(squareProfile, {
	height: 2,
	scale: v2(0.3, 0.8), // Different X and Y scaling
	center: true,
})

const rectProfile = square({ size: v2(0.5, 2), center: v2(0.25, 0) })
/** Revolve a rectangle touching the axis. */
export const cylinder = rotateExtrude(rectProfile)

const circleProfile = circle({ radius: 0.5, center: v2(1, 0) })
/** Revolve an offset circle to leave a hole in the center. */
export const torus = rotateExtrude(circleProfile, {})

/** Stop the rectangular sweep after half a turn. */
export const halfCylinder = rotateExtrude(rectProfile, {
	angle: Math.PI, // 180 degrees
})

/** Twist the square by 180° while shrinking it to one fifth of its width. */
export const complexExtrusion = linearExtrude(squareProfile, {
	height: 2,
	twist: Math.PI, // 180 degree twist
	scale: 0.2, // Scale down significantly
	center: true,
})

/** The grid shows all eight solids together. */
export default union(
	extrudedBox,
	rectPyramid.translate(v3(0, 4, 0)),
	halfCylinder.translate(v3(-8, 0, 0)),
	pyramid.translate(v3(-4, 0, 0)),
	twistedPrism.translate(v3(4, 0, 0)),
	torus.translate(v3(8, 0, 0)),
	cylinder.translate(v3(0, -4, 0)),
	complexExtrusion.translate(v3(0, -8, 0))
)
