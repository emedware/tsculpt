# Model notes

Model notes carry Markdown guidance from a sculpt file to the viewer. Authors write JSDoc comments above the file imports or model exports to explain print orientation, parameter meaning, expected failures or other context that belongs beside the model. Notes appear in the parameters sidebar between Parameters and Status.

## Authoring

```ts
/**
 * # Print notes
 *
 * Print flat with supports under the overhang.
 */
import { assert, box, v3 } from 'tsculpt'

/**
 * ## Default export
 *
 * Width is controlled by **Width** (4–20 mm).
 */
export default function part({ Width = 20 } = {}) {
  assert(Width >= 4).error`Width must be at least 4 mm`
  return box({ radius: v3(Width / 2, 5, 2) })
}
```

- Leading JSDoc blocks before the first top-level statement are file-wide notes when that statement is an import. Multiple blocks appear in source order.
- In an import-free file, JSDoc leading the first model belongs to that model.
- JSDoc attached to the selected model's declaration or export belongs to that export. Named, default, aliased and constant exports resolve through local declarations; JSDoc on the export site wins over the local declaration it exposes.
- Structured tags such as `@param` are left for TypeScript and do not become note text. Markdown line breaks and indentation are preserved.
- Describe expectations statically with applicable parameter thresholds instead of interpolating runtime parameter values.
- JSDoc for unrelated helpers does not appear solely because a model calls them.

## Display behavior

- One **Notes** section holds the selected export's notes, with file-wide notes first.
- Headings, paragraphs, lists, blockquotes, fenced code, emphasis and links render as Markdown; raw HTML stays escaped text.
- Links allow `http`, `https`, `mailto`, fragments and relative paths; other schemes render as plain text.
- Identical Markdown after common indentation and outer whitespace normalization appears once, keeping the first occurrence. Internal indentation stays intact.
- The Notes section is omitted when there are no non-empty notes.
- Switching exports selects that export's documentation from workspace metadata. Documentation survives a documented render failure, and comment-only hot reload refreshes it.

## Scripts and advanced scopes

Notes are static model documentation, not runtime output. `withDiagnostics` results and render packs do not carry notes, and `assert`, `warn` and `info` findings are reported separately as diagnostics. The viewer reads file-wide and per-export documentation from workspace metadata extracted at transform time.
