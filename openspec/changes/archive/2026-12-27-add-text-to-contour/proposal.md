# Proposal

## Why

Labels, logos and text-shaped parts (Tier 2 of the modeling backlog) require turning a string into 2D contours that can be extruded like any other profile. No operation produces glyph geometry today, so text has to be hand-traced into polygons — the kind of manual topology work sculpt files are meant to avoid.

## What Changes

- Add `textContour(text, options)` producing a 2D contour for a single line of text: glyph outlines laid out left-to-right with the font's advances and kerning, scaled to `size`, baseline at `y = 0`, optionally centred or right-aligned.
- Accept TTF/OTF font bytes from the caller and parse them with a new dependency (`opentype.js`), so no font is bundled or implied; document that the caller supplies a font they are licensed to use.
- Flatten glyph outlines into polylines at the existing sampling precision (`generation.grain`) and normalise them through the existing 2D boolean capability into non-overlapping shapes with counters as holes.
- Reject missing/unparseable font data, absent glyphs, newlines (single line only) and invalid sizes/alignment with descriptive errors.
- Export the operation as a lifted computed function and document usage, limits and supported text.

## Capabilities

### New Capabilities

- `text-contours`: turn a text string plus caller-supplied font data into valid 2D contours.

### Modified Capabilities

None.

## Impact

New dependency `opentype.js` (MIT), a new core module and public export, a test-only font fixture for deterministic tests, and docs (`openspec/missing.md` Tier 2 entry, `press/docs/geometry-model.md`). Mesh-native output reuses the existing Clipper2 normalisation and cap triangulation.
