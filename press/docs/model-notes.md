# Model notes

Model notes carry Markdown guidance from a sculpt file to the viewer. Authors use the `note` tagged template to explain print orientation, parameter meaning, expected failures or other context that belongs beside the model. Notes appear in the parameters sidebar between Parameters and Status.

## Authoring

```ts
import { assert, box, note, v3 } from 'tsculpt'

note`# Print notes\n\nPrint flat with supports under the overhang.`

export default function part({ Width = 20 } = {}) {
  note`## Default export\n\nWidth is **${Width} mm**.`
  assert(Width >= 4, 'Width must be at least 4 mm')
  return box({ radius: v3(Width / 2, 5, 2) })
}
```

- The tag interpolates values like a template literal.
- Notes emitted during module initialization, including tracked initialization scopes that settle before the module is used, are file-wide and appear for every export.
- Notes emitted while an export runs belong to that model and its current parameter values.
- Place expected-behavior notes before checks that can fail so the guidance stays visible beside an error.
- A note outside a managed evaluation is harmless and simply returns its normalized Markdown.

## Display behavior

- One **Notes** section holds all notes for the current preview, with file-wide notes first.
- Headings, paragraphs, lists, blockquotes, fenced code, emphasis and links render as Markdown; raw HTML stays escaped text.
- Links allow `http`, `https`, `mailto`, fragments and relative paths; other schemes render as plain text.
- Identical Markdown after common indentation and outer whitespace normalization appears once, keeping the first occurrence. Internal indentation and distinct interpolated values stay intact.
- The Notes section is omitted when there are no non-empty notes.
- Notes follow accepted preview outcomes: notes emitted before a failure stay visible with the error, reused computation branches keep their notes, and stale results from an older export or parameter value are discarded.

## Scripts and advanced scopes

`withDiagnostics` results include a `notes` array alongside `diagnostics`. Failures carry attached notes through the worker boundary so hosts can display them with the error. The viewer stores file-wide notes in workspace metadata and refreshes them with module invalidation, while model notes travel with the rendered pack. Tracked module-initialization notes—including suspended scopes that settle before export use—are file-wide, available to every export and on the first render, ordered before model notes, and deduplicated by normalized Markdown.
