# Design

## Context

The public subtraction operation reaches the native ts-csg backend through WASM. The native convex-cutter branch in `crates/ts-csg/src/bsp.rs` assembles retained source polygons and reversed cutter polygons before conversion to indexed triangles. Conversion includes vertex welding and T-junction stitching. The stage that introduces the hub’s open edges is unconfirmed.

## Goals / Non-Goals

**Goals**

- Keep the existing mesh-native Boolean API and obtain an exportable, closed hub with the same cut height and socket geometry.
- Verify closure at both the backend and the exported mesh.

**Non-Goals**

- General mesh repair, solid lofts, and 3D fillets or chamfers.
- Intersection robustness and disconnected cutters.

## Decisions

- Reproduce the issue with the pointed hub and one oversized box, then localize unmatched edges before and after triangle conversion and adapter cleanup. Fix the demonstrated failure in shared subtraction or its topology processing. A generic hole-fill pass could mask lost faces or change socket geometry.
- If the failure calls for specialized handling of a single crossing plane, derive the cap from the same boundary segments used by the retained surface and restrict dispatch to cutters whose other planes cannot intersect the source. Keep the existing subtract syntax so authors use the operation they already know.
- Replace the manual triangular cap only after the backend and exported result meet the spec. Preserve the cut height and the assembly preview transform.

## Risks / Trade-offs

- A tolerance or stitching change can collapse small features or affect unrelated Booleans. Check the existing native and WASM suites and preserve small socket details.
- A closed result can still have an incorrect cap. Check plane position, footprint, absence of material below the plane, and preserved socket geometry alongside edge incidence.
