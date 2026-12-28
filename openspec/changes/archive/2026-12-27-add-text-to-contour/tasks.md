# Tasks

## 1. Font parsing and glyph sampling

- [x] 1.1 Add `opentype.js` to `package.json` with a lazy import in a new text module, plus a small OFL-licensed font fixture under test fixtures excluded from the published files; verify the fixture parses and the dependency installs.
- [x] 1.2 Convert glyph path commands (`M`, `L`, `Q`, `C`, `Z`) into flattened polylines at `generation.grain` precision; verify tests assert reduced grain yields more vertices for the same glyph and that no analytic path object escapes.
- [x] 1.3 Implement per-glyph layout (em scaling via `unitsPerEm`, advances, kerning pairs, baseline at 0, `align` shifts); verify tests assert the second of `'AB'` lies right of the first with the expected advance gap and that `'center'`/`'right'` shift the total advance as specified.

## 2. Normalisation and validation

- [x] 2.1 Normalise flattened rings through Clipper2 union into non-overlapping shapes with CCW outers and CW holes; verify tests for `'o'` (one hole), `'B'` (holes), an overlapping-outline glyph, and triangulation success.
- [x] 2.2 Implement option and font validation: missing/corrupt font, character without a glyph (naming character and code point), newline in text, non-positive/non-finite size, unknown align; verify each rejection has a test asserting the error and that empty/whitespace text returns an empty contour.

## 3. Public API, documentation and integration

- [x] 3.1 Export `textContour` and its option type from the core barrel as a lifted computed function; verify a computed test resolves a text contour and an extrusion test producing a closed printable solid from `'A'`.
- [x] 3.2 Update `openspec/missing.md` (replace the text-to-contour entry with the delivered behavior, font requirement and limits) and `press/docs/geometry-model.md` (note glyph flattening at grain precision); verify the documented example matches a test.
- [x] 3.3 Run `npm test`, `npm run check:type` and `npm run test:integration`; verify all pass.

## Workflow follow-up

- Archive the change after review and verification pass.
