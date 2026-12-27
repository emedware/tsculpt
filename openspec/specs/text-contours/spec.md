# text-contours Specification

## Purpose

Turn a single line of text plus caller-supplied TTF/OTF font data into valid 2D contours whose glyphs, counters and spacing can be extruded, transformed and booleaned like any other profile.

## Requirements

### Requirement: Text to contour

`textContour(text, options)` SHALL produce a 2D contour for one line of text: one shape per glyph outline component with counters as holes, laid out left-to-right by font advances plus kerning, scaled so the font em equals `options.size` (default 1), with the baseline at `y = 0` and the first glyph's pen starting at `x = 0` (shifted by `align`: `'left'` default, `'center'`, `'right'`).

#### Scenario: Single letter

- **WHEN** `textContour('A', { font, size: 10 })` is called
- **THEN** the result is a `Contour` with one outer shape above the baseline and its height does not exceed the em size

#### Scenario: Counters become holes

- **WHEN** `textContour('o', { font, size: 10 })` is called
- **THEN** the shape has a hole inside its outer polygon and triangulation succeeds

#### Scenario: Multiple letters advance

- **WHEN** `textContour('AB', { font, size: 10 })` is called
- **THEN** the result has a shape for each glyph and the second glyph's bounds lie to the right of the first with a gap equal to the font advance plus kerning

#### Scenario: Whitespace only

- **WHEN** `text` contains only whitespace or is empty
- **THEN** an empty contour is returned

#### Scenario: Alignment shifts the line

- **WHEN** `align: 'center'` or `align: 'right'` is used
- **THEN** the line is shifted so its total advance is centred on or ends at `x = 0` respectively

### Requirement: Font input validation

`options.font` SHALL be required TTF/OTF bytes (`ArrayBuffer` or `Uint8Array`). Missing or unparseable font data, characters absent from the font, newline characters, non-finite or non-positive sizes and unknown alignments SHALL throw a descriptive error and return no geometry.

#### Scenario: Missing or invalid font

- **WHEN** `options.font` is omitted or contains bytes that are not a font
- **THEN** an error naming the font input is thrown

#### Scenario: Character not in the font

- **WHEN** a character has no glyph in the supplied font
- **THEN** an error naming that character and its code point is thrown

#### Scenario: Multi-line text

- **WHEN** `text` contains a newline
- **THEN** an error states that only single-line text is supported

#### Scenario: Invalid size or alignment

- **WHEN** `size` is 0, negative or non-finite, or `align` is not one of the supported values
- **THEN** an error naming the invalid option is thrown

### Requirement: Glyph geometry is mesh-native and normalised

Glyph outlines SHALL be flattened into straight-line vertices at the current sampling precision (more vertices when `generation.grain` is reduced) and normalised with the existing 2D boolean capability into non-overlapping shapes with outer polygons counter-clockwise and holes clockwise; no analytic curve is retained.

#### Scenario: Overlapping glyph outlines normalise

- **WHEN** a glyph's outline contains overlapping or self-touching contours
- **THEN** the returned shapes do not overlap, every hole lies inside its outer polygon and triangulation succeeds

#### Scenario: Text extrudes to a printable solid

- **WHEN** the contour for 'A' is linearly extruded
- **THEN** the mesh is closed and `analyze()` reports `printable`

#### Scenario: Grain controls glyph sampling

- **WHEN** `generation.grain` is reduced and the same text is built again
- **THEN** the glyph contours have more vertices

### Requirement: Computed text access

`textContour` SHALL be exported through the public API as a computed function so its options and result compose with other computed geometry.

#### Scenario: Computed text

- **WHEN** `textContour` is called through the public API
- **THEN** the result is computed geometry that resolves to the contour
