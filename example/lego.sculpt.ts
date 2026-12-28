import { box, cylinder, subtract, union, v3, type Decimal } from 'tsculpt'

/**
 * LEGO-compatible 4x2 brick / plate (all dimensions in mm, Z=0 at the underside).
 *
 * System dimensions (LEGO basic brick):
 *   pitch 8.0, body 31.8 x 15.8 (0.2 clearance per side so bricks sit together),
 *   stud Ø4.8 x 1.8 high on the 8 mm grid, wall 1.2, top slab 1.0,
 *   underside tubes (rings) Ø6.51 outer / Ø4.26 inner at the interior grid
 *     positions, 6 long (for a 2x4: 3 tubes, between the stud columns).
 * Heights: standard brick 9.6 (= 5 plates), plate 3.2 (= brick / 3, plus studs).
 *   Total height incl. studs: 11.4 (brick), 5.0 (plate).
 */

// @group Dimensions
const PITCH = 8
const BRICK_HEIGHT = 9.6
const PLATE_HEIGHT = 3.2

const BODY = { x: 4 * PITCH - 0.2, y: 2 * PITCH - 0.2 } // 31.8 x 15.8
const WALL = 1.2 // side wall thickness
const TOP = 1.0 // underside of the top slab measured from the body top
const STUD_R = 2.4 // Ø4.8
const STUD_H = 1.8
const TUBE_OUTER_R = 6.51 / 2
const TUBE_INNER_R = 4.26 / 2
const TUBE_H = 6 // standard tube length (capped by the cavity depth on plates)
const SEGMENTS = 48 // tessellation for studs/tubes

/** Stud/tube centres on the 8 mm grid, centred on the origin. */
function gridPositions(countX: number, countY: number) {
  const pts: { x: number; y: number }[] = []
  for (let i = 0; i < countX; i++)
    for (let j = 0; j < countY; j++)
      pts.push({
        x: (i - (countX - 1) / 2) * PITCH,
        y: (j - (countY - 1) / 2) * PITCH,
      })
  return pts
}

function build(height: number) {
  if (!(height > TOP + STUD_H)) throw new Error(`Height ${height} too small`)

  // Body resting on Z=0.
  const body = box({
    radius: v3(BODY.x / 2, BODY.y / 2, height / 2),
    center: v3(0, 0, height / 2),
  })

  // Studs on top of the body (overlap slightly so the union is robust).
  const studs = gridPositions(4, 2).map(({ x, y }) =>
    cylinder({
      radius: STUD_R,
      height: STUD_H + 0.5,
      center: v3(x, y, height + STUD_H / 2 - 0.25),
      segments: SEGMENTS,
    }),
  )
  const withStuds = union(body, ...studs)

  // Hollow underside: cavity leaves the WALL-thick side walls and TOP-thick roof.
  const cavityDepth = height - TOP
  const cavity = box({
    radius: v3((BODY.x - 2 * WALL) / 2, (BODY.y - 2 * WALL) / 2, cavityDepth / 2 + 0.5),
    // Overshoot below Z=0 to cut cleanly through the rim; roof stays TOP thick.
    center: v3(0, 0, cavityDepth / 2 - 0.5),
  })
  const hollow = subtract(withStuds, cavity)

  // Underside grip tubes at the interior grid positions (3 for a 2x4),
  // hanging from the roof into the cavity. Tube tops are embedded in the roof.
  const tubeLength = Math.min(TUBE_H, cavityDepth - 0.5)
  if (!(tubeLength > 0)) return hollow
  // WORKAROUND (tsculpt 0.1.1 tube() winding bug): tube() builds its top cap
  // reversed, so union() with a tube silently clips to the tube band.
  // Build each ring as outer cylinder minus inner cylinder instead.
  const rings = gridPositions(3, 1).map(({ x, y }) =>
    subtract(
      cylinder({
        radius: TUBE_OUTER_R,
        height: tubeLength + 0.5,
        center: v3(x, y, cavityDepth - (tubeLength + 0.5) / 2 + 0.5),
        segments: SEGMENTS,
      }),
      cylinder({
        radius: TUBE_INNER_R,
        height: tubeLength + 2.5,
        center: v3(x, y, cavityDepth - (tubeLength + 0.5) / 2 + 0.5),
        segments: SEGMENTS,
      }),
    ),
  )
  return union(hollow, ...rings)
}

export default function brick({
  // @group Dimensions
  Height: height = BRICK_HEIGHT as Decimal<3.2, 9.6>,
} = {}) {
  return build(height)
}

/** Standard full-height brick: 31.8 x 15.8 x 11.4 (incl. studs). */
export function brickStandard() {
  return build(BRICK_HEIGHT)
}

/** 1/3-height plate: 31.8 x 15.8 x 5.0 (incl. studs). */
export function plate() {
  return build(PLATE_HEIGHT)
}

