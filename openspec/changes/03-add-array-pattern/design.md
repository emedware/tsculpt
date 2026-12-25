# Design

## Context

`AMesh` has `translate`, `rotate`, `transform`, `union` (via DI `union3`) and `bbox`; `AContour` has `translate`, `rotate`, `transform`, `union` (via DI `union2`). Boolean backends reduce N inputs pairwise (`booleanReduce` in `src/algorithms/ts-csg.ts`), so a pattern of N copies costs N−1 booleans in union mode. `Mesh` constructor deduplicates vertices via `VectorMap` (epsilon grid) and filters degenerate faces. `Contour` asserts distinct shapes via `@assert.integrity`.

## Goals / Non-Goals

**Goals:**
- Three pattern types with predictable placement semantics.
- Union by default; mesh merge mode for non-overlapping copies without booleans.
- Validation and computed-facade exposure.

**Non-Goals:**
- No spacing-from-bounds/fit-to-size logic; `step`/`spacing` are explicit.
- No 2D merge mode (contours keep union only; overlapping shapes would violate the distinct-shapes invariant).
- No UI controls.

## Decisions

- **Placement**: linear offsets `i·step`; grid iterates `x = 0…cx−1`, `y = 0…cy−1`, `z = 0…cz−1` with `counts` and `spacing` per axis; circular rotates copy `i` by `i·angle/count` (full turn) or `i·angle/(count−1)` (partial sweep). Counts must be integers ≥ 1 (grid allows 1 per axis).
- **Combination**: union mode calls the existing `union3`/`union2` with the transformed copies. `count = 1` (or a 1×1×1 grid) returns the source unchanged without invoking a boolean. Results are `MaybePromise` because the backends are async; methods are marked `markComputedMethod` with default `registry` return mode.
- **Mesh merge mode**: build a single `Mesh` from concatenated vertex arrays and face index arrays offset by each copy's vertex count. This bypasses booleans; it is documented for non-overlapping copies (overlapping copies remain overlapping geometry).
- **Validation**: `count` must be a finite integer ≥ 1; grid counts must be finite integers ≥ 1; `step`/`spacing` components and `angle`/`center`/`axis` must be finite; circular `count = 1` returns the source before dividing by `count − 1`.
- **Circular options**: `{ axis?: Vector3; center?: Vector3; angle?: number }` for meshes (defaults: `axis = (0,0,1)`, `center = (0,0,0)`, `angle = 2π`) and `{ center?: Vector2; angle?: number }` for contours (defaults origin, `2π`).

## Risks / Trade-offs

- Union mode with large counts is expensive (N−1 booleans). Mitigation: document; merge mode avoids booleans for disjoint copies.
- Merge mode produces non-manifold/overlapping geometry if copies overlap. Mitigation: documented contract and tests use disjoint copies.
- `Contour` integrity checks reject overlapping shapes in a contour; contour patterns therefore rely on union to combine.
