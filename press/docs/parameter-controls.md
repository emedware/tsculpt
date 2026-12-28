---
title: parameter-controls
---

# parameter-controls

Let users adjust generation parameters with sliders and numeric inputs that display and commit values predictably.

## How it works

### Live slider value

While a parameter slider is being interacted with, its numeric input displays the slider's current value instead of the last committed value.

When a user drags a parameter slider, the numeric input shows the value at the slider's current position before the drag is released.

When a user changes a parameter slider with the keyboard or by clicking its track, the numeric input shows the new value immediately.

### Commit on interaction

A drag commits the parameter value when the drag ends; track clicks and keyboard changes commit on the change itself, so the owning viewer re-renders with the new value.

When a user clicks a parameter slider track, the new value is committed to the parent and the rendered mesh updates.

When a user changes a parameter slider with the keyboard, the new value is committed to the parent and the rendered mesh updates.

When a user drags a parameter slider and releases it, the new value is committed on release and the rendered mesh updates.

### Committed value display

After the parent applies a committed value, the numeric input displays the committed model value and stops showing the slider preview.

When the parent updates the parameter to the committed value, the numeric input shows that value as the model value.

## Try it

Drive viewer controls from a sculpt's declared parameters: label a property with a string key and give it a `Decimal`/`Integer` range; the viewer renders a slider plus numeric input, shows the live drag value, and commits on release (track clicks and keyboard edits commit immediately).

```ts
import { type Decimal, box } from 'tsculpt'

export default function block({
  'Block radius': radius = 5 as Decimal<1, 10>,
} = {}) {
  return box({ radius })
}
```

Open the block in `npx tsculpt dev`, drag **Block radius**, and watch the numeric field follow the slider before the mesh recomputes on release.

## Shared labels across exports

Within one sculpt file, the exact label is the identity of a model value — not its group, export, or local binding name. Declare `'Rod diameter'` on several exports (flat, under `// @group`, or inside nested destructuring groups) and one edit drives all of them; the viewer and CLI reconstruct only each export's declared arguments from that shared label map. Distinct labels stay independent, and a label-only value survives group moves and binding renames.

If two declarations of one label disagree on type, range, choices, unit, or default, evaluation stops and reports both declaration paths — neither wins by order. Declare a unit with a leading `// @unit mm` comment on the parameter; differing units conflict like differing ranges. Declare editable controls with a type assertion such as `as Decimal<10, 30>`, `as boolean`, or a union of string choices. Plain defaults remain ordinary function defaults. Metadata can resolve literal values, simple arithmetic, and supported expressions in top-level `const` declarations. Mutable variables and function calls remain runtime defaults. A single unresolved control is hidden in the viewer, and repeated declarations with unresolved metadata report both paths. The [dev viewer example](../../example/parameters/shared-parameters.sculpt.ts) lets you switch between the `pin` and `socket` exports. The embedded Press demo shows both parts together. The coat-rack (`example/coat-rack.sculpt.ts`) declares it on `hangerHub`, `foot`, `centerHooks`, and `sideHooks` at the Ø18 reference, while `Show rods` remains exclusive to the hub.

Move **Rod diameter** in the demo to resize both parts together. When using the CLI, pass the exact label at the top level, for example `--params '{"Rod diameter":19}'`.

<<< @/demos/shared-parameters.sculpt.ts

<Demo name="shared-parameters" />

## See also

- [Parameter workspace](./parameter-workspace.md) — relevance discovery (active/conditional/unrelated), derived values, cross-field validation and scoped updates.
- [Getting started](./quickstart.md)
