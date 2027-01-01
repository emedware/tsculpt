# Authoring target

These sketches describe consumer behavior. API spelling is illustrative.

```ts
function brickBody(height: number) {
  const body = box(31.8, 15.8, height).shell({ open: 'bottom', wall: 1.2, roof: 1 })
  const studs = cylinder({ diameter: 4.8, height: 1.8 }).grid([4, 2], 8).on(body.top)
  const tubes = tube({ outerDiameter: 6.51, innerDiameter: 4.26, height: Math.min(6, height - 1) })
    .grid([3, 1], 8).under(body.roof)
  return union(body, studs, tubes)
}
```

Center both patterns on the body. Seat studs on its upper face and tubes against the roof underside. Attachment must yield one closed printable body. Check both heights and stacked seating against the existing fixtures.

```ts
const stock = roundStock({ diameter: rodDiameter })
const joint = stock.mating({ fit })
const socket = joint.socket({ depth: socketDepth, wall: 3 })
const hook = hookBody.bore(joint)
```

The rack declares the selected relationship once. Resolve its geometry under the active printer, material and calibration. Use distinct named fixture records to demonstrate PLA and PETG. Keep measured allowances inspectable through structured results.

## Integration decisions

Use improve-geometry-composability for evaluation boundaries and add-shared-printing-context for printing settings. Keep the enclosure's board datum, fastening and keep-outs visible. Review repeated board parameter metadata across exports before proposing a shared declaration mechanism. Use the arm to verify pose-independent print geometry and the manifold to verify both open passages. Preserve independently callable exports and native print coordinates. Measure viewer responsiveness on the current design. Compare optimizations at matching geometry and sampling.

Use structured results for manufacturing assertions and geometric measurements for design-specific checks. Review remaining infrastructure in the complete example, including imported helpers. Record concrete public API gaps discovered during migration.

## Enclosure shared design controls review

After migrating the enclosure to the shared printing context, the remaining
repeated declarations are the model controls (board/keep-out dimensions,
fastening, button, vent, label, gasket and engraving values) that appear in
the signatures of the exports that use them. Those declarations are already
single-source per export signature with narrow internal `Pick` types, and the
shared manufacturing controls now come from `libraryParameters` /
`manufacturingParameters()` rather than being repeated in each signature.
Adding a separate shared model-control declaration mechanism would duplicate
the parameter metadata, binding and range-analysis pipeline for no current
consumer and would make independently callable exports harder to read. A
separate parameter declaration change is therefore not justified now; the
concrete friction is limited to repeated board-like metadata across a few
exports and is recorded in `openspec/debt.md` for reconsideration if more
integrated examples need the same board controls.
