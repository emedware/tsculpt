# Feature demos

Use the controls on these guide pages to see how each modeling operation changes the result. Each page includes the sculpt source.

| Demo | What to try |
| --- | --- |
| [Bézier plate](./parametric-curves.md) | Change the curve rise, then increase the segment count to smooth the curved edge. |
| [Boolean cuts](./solid-booleans.md) | Change **Hole diameter** to resize the four mounting holes. |
| [Convex hull](./convex-hull.md) | Change the spacing between the input bodies and inspect the envelope that encloses them. |
| [Solid loft](./solid-loft.md) | Change the size and tilt of the upper profile to see how the connecting sides change. |
| [Branching lofts](./branching-lofts.md) | Change the outlet offset and bore size to split a hollow inlet into two outlets, or inspect the sealed passage export. |
| [Guided sweep](./guided-sweep.md) | Change the taper and twist, or switch to the closed loop carrying a full turn of twist. |
| [Surface patches](./surface-patches.md) | Change lift and sag to reshape the four-boundary transition and its tangent continuity. |
| [NURBS surfaces](./nurbs-surfaces.md) | Change the middle weight to reshape the rational quarter circle and height to sweep the patch; inspect the reference radius and shared boundary samples. |
| [Wall draft](./wall-draft.md) | Change the draft angle to taper selected enclosure walls about a fixed neutral section. |
| [Target extrusion](./target-extrusion.md) | Move and tilt a small reference face, then change the signed setback to stop short of, meet or extend beyond its supporting plane. |
| [Edge rounding](./solid-fillet-chamfer.md) | Change the edge size to compare the sharp and rounded shapes. |
| [Variable-radius fillets](./variable-fillets.md) | Vary the base and tip radii along a rib and inspect the junction export. |
| [Patterns](./geometry-patterns.md) | Change the hole diameter or skipped site to repeat holes along a curve or across face coordinates. |
| [Local mesh edits](./local-mesh-edits.md) | Change one pocket diameter on a tiled plate and compare the local report with the full rebuild export. |
| [Solid deformation](./solid-deformation.md) | Change the bend radius or twist angle to bend, twist and taper a finished bar about its fixed base; switch to the `bend`, `twist` and `custom` exports and check seam closure. |
| [Geometric constraints](./geometric-constraints.md) | Resize the shaft inside a concentric sleeve while the center, radial gap and wall stay fixed; check the solved, underconstrained and conflicting reports. |
| [Projection and thickening](./mesh-projection.md) | Tilt the projection plane to change the footprint, then adjust plate thickness independently. |

The [repository examples](https://github.com/emedware/tsculpt/tree/main/example/features) include additional variants for shell thickness, text, topology repair and mesh resolution. The repository guide explains how to open them in the dev viewer or compile them by name.
