# Design

## Context

See `proposal.md` for motivation. Precision is fixed when a shape, curve or primitive is constructed: every constructor currently reads `generation.grain` directly and converts it into a segment count with its own formula:

- 2D shapes (`src/core/shapes.ts`): `max(minimum, ceil(perimeter / grain))` or `ceil(arcLength / grain)`, with per-shape minimums such as 8 for a circle.
- Curves (`src/core/curves.ts`): `defaultSegments = max(2, ceil(controlPolygonLength / grain))`.
- Curved 3D primitives (`src/core/geometries.ts`): cylinder/cone/frustum/tube use `ceil(circumference / grain)`, torus uses outer and ring circumferences, sphere and ellipsoid derive geodesic subdivisions as `ceil(log2(1.051 * radius / grain))`.
- Extrusions (`src/core/extrusions.ts`): `linearExtrude` derives height and twist steps (`ceil(|twist| / (π/8))`), `rotateExtrude` derives `ceil(arcLength / grain)` or `max(9, …)`.
- Fillet arcs (`src/core/types/contour.ts`): `max(1, ceil(arcLength / grain))` per corner arc.

`maxEdgeLength` (already shipped) is resolved in `extrude()` only and establishes the conventions this change follows: default `0`, non-positive/non-finite values disabled, exposed in `globalsConfig` and applied through `withGlobals`.

## Goals / Non-Goals

**Goals:**

- One shared rule for resolving segment counts/subdivisions from the active controls, used by every constructor that samples a curved run.
- Interpretable semantics: `tolerance` bounds deviation, `angleTolerance` bounds facet angle, `minEdgeLength` bounds edge length.
- Identical geometry to today whenever the three new controls are 0.

**Non-Goals:**

- No redefinition, rename or removal of `grain`; it stays the legacy length-based baseline.
- No change to adaptive extrusion path sampling beyond `maxEdgeLength`; `angleTolerance` does not add a frame-rotation criterion to arbitrary paths.
- No re-tessellation of boolean results, imported meshes or exported geometry.
- No per-constructor `tolerance`/`angleTolerance` override; an explicit `segments` remains the only per-call override.
- No analytic curve or B-rep retention.

## Decisions

- **Single resolver.** A new internal module (`src/core/tessellation.ts`) exposes a pure resolver for segment counts (and one for geodesic subdivision levels). Each constructor contributes only its geometry facts — legacy grain-derived count, reference length, worst-case curvature radius, sweep angle, structural minimum, explicit `segments` — and the resolver applies the shared precedence. *Alternative:* patch each formula locally — rejected because precedence and disabled-value handling would drift between call sites.
- **`tolerance` is chordal deviation (sagitta).** For arcs: per-segment angle `θ = 2·acos(1 − tolerance / radius)` (clamped to `[0, π]`), count `ceil(sweepAngle / θ)`. Non-circular shapes (ellipse, capsule, rounded rectangles, ellipsoid) use their largest curvature radius, which is conservative — more segments, never fewer than needed. For free-form sampled curves the resolver starts at the grain estimate and doubles until the midpoint between each pair of consecutive samples lies within `tolerance` of the true curve, with a hard sample ceiling. `grain` stays a chord-length target: a user can now ask for the deviation directly instead of guessing a length. *Alternative:* treat `tolerance` as an alias of `grain` — rejected; it carries no new information and invites confusion about units.
- **`angleTolerance` is in radians.** It bounds the angle between consecutive facets around the curved direction: arc/circle count `ceil(sweepAngle / angleTolerance)`, torus ring count likewise, twist extrusion steps `ceil(|twist| / angleTolerance)`. Geodesic sphere/ellipsoid subdivisions satisfy `θ₀ / 2^n ≤ angleTolerance`, where `θ₀ = 2·asin(1.051/2) ≈ 1.107 rad` is the icosahedron's edge central angle. Radians match the rest of the core API (`sector` angles, `rotate`, `circularArray`). *Alternative:* degrees for slider friendliness — rejected for consistency; users can type exact radian values.


- **`minEdgeLength` caps the count.** `count ≤ max(structuralMinimum, floor(referenceLength / minEdgeLength))`, where `referenceLength` is the sampled boundary/arc length (or sweep length for extrusions). For geodesic spheres the subdivision level is capped by the estimated edge length `1.051·r / 2^n ≥ minEdgeLength`, down to level 0. When a shape is smaller than `minEdgeLength`, the structural minimum wins and construction still succeeds — the control must never produce an invalid polygon or throw.
- **Combination rule.** Effective count = `max(grainEstimate, toleranceRequirement, angleToleranceRequirement)`, then capped by `minEdgeLength`, floored by the structural minimum. Explicit `segments` bypasses the resolver entirely (existing contract). With all three controls at 0 the resolver returns the grain estimate unchanged, so defaults are byte-for-byte compatible.
- **Configuration shape.** `tolerance`, `angleTolerance` and `minEdgeLength` join `GenerationParameters`, `globalsConfig` and `defaultGlobals` as `Decimal` entries with default 0 and non-negative bounds (`tolerance` `[0, 100]`, `angleTolerance` `[0, 3.14]`, `minEdgeLength` `[0, 100]`), rendered automatically by `Parameters.vue`; `withGlobals` needs no structural change because overrides are already partial.

## Risks / Trade-offs

- Tight `tolerance` can multiply vertex counts on dense models → the resolver's curve refinement stops at a documented sample ceiling; the parameters panel exposes the value so a runaway is visible.
- Conservative curvature radius over-tessellates ellipses/ellipsoids → accepted; the result is a smoothness guarantee, and an explicit `segments` still overrides.
- Geodesic angular bound uses the icosahedron edge angle rather than exact face-normal angles → choose the conservative direction so the bound holds; one extra subdivision level is acceptable.
- `minEdgeLength` can silently reduce precision set by `grain`/`tolerance` → precedence is documented in the spec and in `press/docs/geometry-model.md`: deviation bounds raise the count, `minEdgeLength` caps it, structural minimums win.
- Changes to shared constructor formulas could alter existing meshes → default-0 tests assert existing geometry is unchanged; add dedicated tests per constructor.
