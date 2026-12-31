# Authoring printable models in tsculpt

A reader should be able to follow a dimension from its declaration to the feature it controls. A sculpt describes shapes, their placement and how parts fit together. The viewer and CLI evaluate the returned geometry, apply the selected printing settings and expose measurements for inspection.

These five TypeScript sketches show the intended authoring experience. API names are illustrative. Dimensions are in millimetres. Each sketch focuses on the design decision that its example should make easy to see.

## LEGO brick and plate

```ts
const pitch = 8

function brickBody(height: number) {
  const roof = 1
  const body = box(31.8, 15.8, height).shell({ open: 'bottom', wall: 1.2, roof })
  const studs = cylinder({ diameter: 4.8, height: 1.8 })
    .grid([4, 2], pitch)
    .on(body.top)
  const tubes = tube({ outerDiameter: 6.51, innerDiameter: 4.26, height: Math.min(6, height - roof) })
    .grid([3, 1], pitch)
    .under(body.roof)

  return union(body, studs, tubes)
}

export const brickStandard = () => brickBody(9.6)
export const plate = () => brickBody(3.2)
```

Both grids are centered, so each tube sits between four studs. The roof supplies the attachment face and limits tube depth on the plate. The author returns one printable solid directly. The evaluator handles intermediate mesh computation.

## Coat rack

```ts
const rod = roundStock({ diameter: rodDiameter })
const joint = rod.mating({ fit: 'sliding' })

const socket = joint.socket({ depth: socketDepth, wall: 3 })
const hook = hookBody.bore(joint)
```

The rod defines the nominal diameter for both features. Sliding fit expresses how they should work. Material, such as PLA or PETG, is a standard printing parameter shared by the affected exports. The selected printer, material and matching calibration determine the allowance. The resolved clearance is available in the manufacturing report.

## Electronics enclosure

```ts
const board = pcb({ size: [80, 50, 1.6], holes: mountingPoints })
const enclosure = caseAround(board, { wall: 2, clearance: 3, height: 25 })

const base = enclosure.base.mount(board, { fastener: 'M3' }).vent(ventPattern)
const lid = enclosure.lid
  .join(base, { type: fastening })
  .engrave(label)
  .bore(buttons, { fit: 'sliding' })

return assembly({ base, lid, buttons, gasket }).reference(board)
```

The board supplies the footprint and mounting pattern. Base and lid follow the same perimeter when board dimensions change. Each printable member has its own export. The board remains visible as a placement reference in the assembly.

## Articulated arm

```ts
const shoulder = revolute(base, upperArm, {
  axis: shoulderAxis, pin: shoulderPin, fit: 'sliding', angle: shoulderAngle,
})
const elbow = revolute(upperArm, forearm, {
  axis: elbowAxis, pin: elbowPin, fit: 'sliding', angle: elbowAngle,
})

return assembly(base, upperArm, forearm, shoulderPin, elbowPin).joints(shoulder, elbow)
```

Each joint names the two members, their common axis and the angle that controls their pose. Changing the shoulder angle carries the elbow and forearm with it. Printable links retain their local coordinates. Path analysis can inspect intermediate poses for collisions.

## Duct manifold

```ts
const outlets = [
  outlet.rotateY(angle),
  outlet.rotateY(-angle),
]

return manifold({ inlet, outlets, wall })
```

Here the inlet and outlet describe port sections in local frames. The two placements express the branch symmetry. The target is a continuous wall around a passage from the inlet to each outlet. A construction using sections and lofts fits this goal when it lets the reader see how the junction is formed.

## Using these sketches in review

Trace the geometry through the sculpt and its helpers. Check that the source makes each consequential dimension, datum and fit visible. Use the existing demo fixtures to verify seating, clearance, connectivity and printable topology. The package should deliver those measurements without requiring a designer to format diagnostic messages or add `await (...).compute()` between ordinary modeling operations.
