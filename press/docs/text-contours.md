---
title: text-contours
---

# text-contours

Turn a single line of text plus caller-supplied TTF/OTF font data into valid 2D contours whose glyphs, counters and spacing can be extruded, transformed and booleaned like any other profile.

## How it works

### Text to contour

`textContour(text, options)` produces a 2D contour for one line of text: one shape per glyph outline component with counters as holes, laid out left-to-right by font advances plus kerning, scaled so the font em equals `options.size` (default 1), with the baseline at `y = 0` and the first glyph's pen starting at `x = 0` (shifted by `align`: `'left'` default, `'center'`, `'right'`).

When `textContour('A', { font, size: 10 })` is called, the result is a `Contour` with one outer shape above the baseline and its height does not exceed the em size.

When `textContour('o', { font, size: 10 })` is called, the shape has a hole inside its outer polygon and triangulation succeeds.

When `textContour('AB', { font, size: 10 })` is called, the result has a shape for each glyph and the second glyph's bounds lie to the right of the first with a gap equal to the font advance plus kerning.

When `text` contains only whitespace or is empty, an empty contour is returned.

When `align: 'center'` or `align: 'right'` is used, the line is shifted so its total advance is centred on or ends at `x = 0` respectively.

### Font input validation

`options.font` is required TTF/OTF bytes (`ArrayBuffer` or `Uint8Array`). Missing or unparseable font data, characters absent from the font, newline characters, non-finite or non-positive sizes and unknown alignments throw a descriptive error and return no geometry.

When `options.font` is omitted or contains bytes that are not a font, an error naming the font input is thrown.

When a character has no glyph in the supplied font, an error naming that character and its code point is thrown.

When `text` contains a newline, an error states that only single-line text is supported.

When `size` is 0, negative or non-finite, or `align` is not one of the supported values, an error naming the invalid option is thrown.

### Glyph geometry is mesh-native and normalised

Glyph outlines are flattened into straight-line vertices at the current sampling precision (more vertices when `generation.grain` is reduced) and normalised with the existing 2D boolean capability into non-overlapping shapes with outer polygons counter-clockwise and holes clockwise; no analytic curve is retained.

When a glyph's outline contains overlapping or self-touching contours, the returned shapes do not overlap, every hole lies inside its outer polygon and triangulation succeeds.

When the contour for 'A' is linearly extruded, the mesh is closed and `analyze()` reports `printable`.

When `generation.grain` is reduced and the same text is built again, the glyph contours have more vertices.

### Computed text access

`textContour` is exported through the public API as a computed function so its options and result compose with other computed geometry.

When `textContour` is called through the public API, the result is computed geometry that resolves to the contour.

## Try it

Lay out one line of text from caller-supplied font bytes. `size` is the em size, the baseline is `y = 0`, and `align` shifts the whole line. Glyph counters (the hole in `o`) become contour holes automatically. The runnable source of record is the repository sculpt [`example/features/text.sculpt.ts`](https://github.com/emedware/tsculpt/blob/main/example/features/text.sculpt.ts) — which loads its bundled font from [`example/features/font.mjs`](https://github.com/emedware/tsculpt/blob/main/example/features/font.mjs) (base64) instead of a placeholder path, so it works in the browser, the CLI and Node alike. Excerpt of the linked file (the linked file is the runnable source):

```ts
import { type Decimal, linearExtrude, textContour } from 'tsculpt'
import base64 from './font.mjs' // bundled font, as loaded by the linked example

const font = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))

export default function lettering({
  /** Em size */
  size = 20 as Decimal<12, 32>,
  /** Depth */
  depth = 3 as Decimal<1, 6>,
  /** Alignment */
  align = 'center' as 'left' | 'center' | 'right',
} = {}) {
  return linearExtrude(textContour('BO', { font, size, align }), { height: depth })
}
```

From a repository checkout with tsculpt available, run this from the root:

```bash
npx tsculpt compile example/features/text.sculpt.ts -o lettering.stl
```

or preview it with `npx tsculpt dev` and open the `text` entry. For your own project, supply real TTF/OTF bytes the same way (bundle them and decode, or read them in a Node script) — newlines, missing glyphs and unparseable font data throw descriptive errors and return no geometry.

## See also

- [Getting started](./quickstart.md)
