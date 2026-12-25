# Design

## Context

`Contour.from(vertices)` builds a single-shape contour from `Vector2` points (`src/core/types/contour.ts`). Public shapes are plain functions lifted with `lift(...)` in `src/core/public.ts` and re-exported from `src/core/index.ts`; `generation.grain` is the existing tessellation knob used by `shapes.ts` and `geometries.ts`. There are no curve helpers today.

## Goals / Non-Goals

**Goals:**
- Sampling functions that turn control points into `Vector2` polylines.
- Public constructors returning `Contour`, computed-lifted like existing shapes.
- Grain-aware default sampling with a `segments` override.

**Non-Goals:**
- No NURBS, no 3D curve paths, no arc-length parameterization, no trimming/filleting.
- No new dependencies.

## Decisions

- **Bezier**: de Casteljau evaluation for four control points (generalizes later); sample at `t = i / n` for `n = segments` (default from grain). Grain-based `n` uses the control polygon length divided by `generation.grain`, minimum 2.
- **Catmull-Rom**: centripetal parameterization (α = 0.5) to avoid cusps/overshoot; open curves add duplicated end points for the tangent calculation, closed curves wrap. `segments` is the total number of sampled segments distributed across spans (open: n−1 spans; closed: n spans). Closed output omits the duplicated start vertex so `Contour` closes implicitly.
- **B-spline**: clamped uniform cubic B-spline via the Cox–de Boor recurrence for open curves (interpolates endpoints); periodic uniform cubic B-spline for closed curves. Requires ≥ 4 control points open, ≥ 3 closed; fewer throws.
- **Sampling density**: default `segments = max(2, ceil(controlPolygonLength / grain))`; for splines the total is distributed across spans so per-span sample count is `max(1, round(total / spans))`. `segments` must be a positive integer; 0, negative, non-integer or non-finite throws.
- **Output**: `Contour.from(vertices)` with `Vector2` points; deduplicate consecutive identical vertices to avoid zero-length edges that would break offset/earcut.
- **Exports**: add functions in `src/core/curves.ts`, wrap with `lift(fn, { name })` in `public.ts`, export from `index.ts` next to shape constructors.

## Risks / Trade-offs

- Grain-based sampling of splines can produce uneven segment lengths across spans; acceptable for contour tessellation and documented.
- Very small grain on long curves can create huge polygons. Mitigation: `segments` override and the existing grain control; document.
- Centripetal Catmull-Rom needs distinct consecutive points; duplicate consecutive points are rejected with a validation error to avoid division by zero.
