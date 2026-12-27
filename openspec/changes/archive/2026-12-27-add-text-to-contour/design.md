# Design

## Context

See `proposal.md` for motivation. 2D geometry is a `Contour` of `Shape`s whose outer polygon runs counter-clockwise and holes clockwise; `src/algorithms/clipper2.ts` already normalises overlapping/self-touching contours into non-overlapping shapes through `union2`, and existing constructors (`circle`, `fillet` arcs) sample curves into vertices at construction using `generation.grain`. Public functions are exposed as computed values with `lift()` in `src/core/public.ts`, and cap triangulation for extrusion uses earcut through `Shape.triangulate`.

## Goals / Non-Goals

**Goals:**

- A single call from text and font bytes to a valid, extrudable `Contour`.
- Deterministic, font-independent invariants (layout origin, alignment, winding, holes, no overlaps) that tests can assert with a bundled fixture font.
- Stay mesh-native: flatten outlines into polylines and normalise with existing code; no analytic curve or font outline object escapes.

**Non-Goals:**

- Multi-line layout, word wrapping, complex-script shaping (Arabic, Indic, ligature shaping beyond the font's default `getPath`), variable fonts and vertical text.
- Font loading, registration, caching, subsetting or bundling a default font.
- SVG text or an SVG-path-string API (callers pass font bytes; SVG path input is a separate concern).
- 3D text: users extrude the contour with `linearExtrude`/`extrude`.

## Decisions

- **Font parsing via `opentype.js`.** Add `opentype.js` (MIT, browser and Node, parses TTF/OTF, exposes advances, kerning and glyph path commands) and parse `ArrayBuffer`/`Uint8Array` with it. *Alternatives:* `fontkit` (larger, Node-first), hand-written TTF parser (out of scope), SVG-path input only (shifts font handling to callers). Load it lazily (`import()`) so the dependency is not in the main bundle path.
- **Layout is per glyph and explicit.** Use `font.charToGlyphIndex(ch)` for presence checks (index 0 is `.notdef` → throw naming the character and code point), advance the pen by scaled glyph advance from `font.unitsPerEm`, and add the scaled kerning value between the previous and current glyph. Scale `size / unitsPerEm`; baseline `y = 0`, first pen at `x = 0`; alignment shifts the finished line by `0`, `-total/2` or `-total`. *Alternative:* `font.getPath(text, …)` only — rejected: it hides per-character errors and advance control.
- **Outline flattening at grain precision.** Convert glyph path commands (`M`, `L`, `Q`, `C`, `Z`) into polylines; flatten quadratic and cubic segments by recursive splitting until the midpoint deviation is within a step derived from `generation.grain` (reusing the same tessellation-first convention as `curves.ts`). When the deferred tessellation controls (`tolerance`/`angleTolerance`) are added they can refine this without changing the API.
- **Normalisation with the existing 2D boolean.** Feed all flattened glyph rings (outer and counters alike) into Clipper2 `union2` (nonzero fill) so overlapping strokes and self-touching outlines become disjoint shapes; then rebuild `Shape`s with CCW outers and CW holes. *Alternative:* classify holes with a point-in-polygon pass by hand — rejected: self-intersecting glyph outlines (common in script fonts) need the clipping kernel.
- **Validation order.** Check option types first (string text, single line, font present, size positive finite, align in set), then parse the font, then check every character has a glyph, then build geometry. Each failure throws before any geometry exists so callers never see partial contours.
- **Computed exposure.** Export `textContour` through `lift({ name: 'textContour' })` so the result composes with transforms, extrusion and booleans like other constructors.
- **Test fixture.** Add a small OFL-licensed font file under a test fixtures directory (excluded from the published `files` list) used only by tests; assertions target invariants (shape/hole counts, layout bounds, winding, triangulation, extrude printability, vertex count monotonicity with `grain`) rather than exact vertex coordinates, so the tests do not depend on the font's outline detail.

## Risks / Trade-offs

- Adding a runtime dependency increases bundle size → lazy import; measure and document in the change notes.
- Glyph quality/kerning varies by font and font version → tests use the fixture and assert geometric invariants only.
- Font licensing is the caller's responsibility → documented explicitly; no font is bundled.
- Complex-script shaping and writing direction are not handled → documented non-goal; errors or naive layout remain predictable (left-to-right advances).
- Degenerate glyph outlines (zero-area contours) from broken fonts → the normalisation step drops empty results and an all-empty result returns an empty contour rather than throwing.
