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

## See also

- [Getting started](./quickstart.md)
