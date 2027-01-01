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

Drive viewer controls from a sculpt's declared parameters: give a property a safe identifier name, a JSDoc caption and a `Decimal`/`Integer` range; the viewer renders a slider plus numeric input, shows the live drag value, and commits on release (track clicks and keyboard edits commit immediately).

```ts
import { type Decimal, box } from 'tsculpt'

export default function block({
  /** Block radius */ blockRadius = 5 as Decimal<1, 10>,
} = {}) {
  return box({ radius: blockRadius })
}
```

Open the block in `npx tsculpt dev`, drag **Block radius**, and watch the numeric field follow the slider before the mesh recomputes on release.

## Property paths and reusable buckets

Within one sculpt file, the case-sensitive input property path identifies a model value — not its caption, group, export, or local binding name. Root fields (`rodDiameter`) and nested input fields (`target.x`) stay independent even when they share a caption. Destructuring aliases resolve the property side (`{ rodDiameter: diameter }` still declares path `rodDiameter`). Prefer reusable defaults with `parameterBucket`:

```ts
import { type Decimal, type Integer, parameterBucket, box, v3 } from 'tsculpt'

const positionBucket = parameterBucket({
  /** X position */ x: 0,
  /** Y position */ y: 0,
  /** Steps */ steps: 1 as Integer<0, 10>,
})
type PositionInput = typeof positionBucket.Input

export function part(
  { target = {}, ...root }: PositionInput & { target?: PositionInput } = {},
) {
  const from = positionBucket(root)
  const to = positionBucket(target)
  return box({ radius: v3(from.x, from.y, from.steps + to.x + to.y) })
}
```

Apply a bucket on the root rest or on a named input binding; `.pick('length', 'width')` projects a subset. Buckets are discovered from local declarations and statically resolvable imports, including packaged buckets whose descriptors travel with the object. A bucket only fills its own absent or `undefined` fields, preserving supplied `0`, `false`, `""` and unrelated root fields. The first JSDoc summary line supplies the viewer caption (additional prose is help); undocumented fields fall back to the identifier. Unsupported dynamic mounts fail discovery with an actionable diagnostic.

If two declarations of one path disagree on type, range, choices, unit, or default — or a path both declares a scalar and a nested group, or one export declares the same path twice — evaluation stops and reports both declarations — neither wins by order. Declare a unit with a leading `// @unit mm` comment on the parameter; differing units conflict like differing ranges. Inline editable controls use a type assertion such as `as Decimal<10, 30>`, `as boolean`, or a union of string choices; plain inline defaults remain ordinary function defaults. Metadata can resolve literal values, simple arithmetic, and supported expressions in top-level `const` declarations. Mutable variables and function calls remain runtime defaults. A single unresolved control is hidden in the viewer, and repeated declarations with unresolved metadata report both paths. The [dev viewer example](../../example/parameters/shared-parameters.sculpt.ts) lets you switch between the `pin` and `socket` exports. The embedded Press demo shows both parts together. The coat-rack (`example/coat-rack.sculpt.ts`) declares `rodDiameter` on `hangerHub`, `foot`, `centerHooks`, and `sideHooks` at the Ø18 reference, while `showRods` remains exclusive to the hub.

Move **Rod diameter** in the demo to resize both parts together. When using the CLI, pass the same nested object shape as the function input, for example `--params '{"rodDiameter":19}'` or `--params '{"target":{"x":2}}'`.

<<< @/demos/shared-parameters.sculpt.ts

<Demo name="shared-parameters" />

## See also

- [Parameter workspace](./parameter-workspace.md) — relevance discovery (active/conditional/unrelated), derived values, cross-field validation and scoped updates.
- [Getting started](./quickstart.md)
