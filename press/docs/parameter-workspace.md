---
title: parameter-workspace
translationPending: true
---

# Parameter workspace

The viewer shows the union of the selected sculpt file's controls — model parameters, reachable built-in generation keys, and namespaced library buckets — and marks each control by relevance to the selected export:

- **Active** controls are read unconditionally by the selected export.
- **Conditional** controls are reachable only behind a branch (or through an opaque/dynamic call). They stay discoverable before the branch runs.
- **Unrelated** controls belong to other exports: they are shown disabled and their values are preserved.
- Controls reachable from no export — for example settings of an imported library that is never used — stay hidden.

Static reachability through imports and local helpers is combined with the per-evaluation generation read set, so a box-only export hides curve-sampling keys while a conditional curved part makes them discoverable. Search narrows by caption, property path, group or source; the **Relevant only** toggle hides unrelated controls. Hiding a control (by search, the toggle, or conditional visibility) never discards its value. Groups form a recursive, collapsible tree keyed by source and property path.

## Derived values, validation and read-only outputs

Declare directives above a parameter:

```ts
// @validate curveRadius - wall > 0 ;; Curve radius must exceed Wall thickness
// @visibleWhen showCurve
/** Curve radius */ curveRadius = 12 as Decimal<4, 30>,
// @derived curveRadius - wall
/** Inner radius */ innerRadius = 9 as Decimal<0, 30>,
```

Derived expressions and validations are pure arithmetic/comparisons over property-path identifiers (quoted path strings are also accepted), evaluated in dependency order. A dependency cycle reports its path (`A -> B -> A`). When a derived value or validation fails — for example a derived radius exceeding the available wall — the viewer reports the failing relationship and retains the last valid result instead of publishing the broken snapshot. Derived values and `@readonly` measurements (mass, cost) are displayed read-only. Units already declared with `// @unit mm` continue to apply.

## Scoped updates and libraries

Edits are bound to an immutable parameter snapshot: the preview cache reuses nodes whose recorded reads did not change, discards late results from older snapshots, and never leaks one file's values or grain into another open file or a concurrent export. The viewer applies the **preview** quality profile to dispatched previews (host/locally stored, via `resolveQualityParameters(base, { preview, final }, kind)`); hosts performing final renders apply the **final** profile with the same helper, so the two never leak into each other; explicit per-operation sampling such as `segments` still wins over generation keys.

Third-party libraries expose a package-keyed descriptor and read only their own namespace through `libraryParameterDescriptor(package, config)` and `createScopedParameterReader(package, values)` from `tsculpt`. A sculpt module re-exports its descriptors (e.g. `export const libraryParameters = [libraryParameterDescriptor('gear-lib', …)]`); the worker discovers them and the viewer classifies them by package source against static reachability — a package no export references stays hidden. Known manufacturing operations also contribute per-export reachability for the specific controls they consume (for example a mating operation exposes printer/material/fit/orientation/feature-class/input-allowance controls but not unrelated compensation or validation controls), and a sculpt using one of those operations gets the standard manufacturing descriptor inferred without exporting one explicitly. A fixed relationship `fit` omits the shared `Fit` control; leaving it unset exposes it. Library keys are namespaced `lib:<package>:<label>`, so same-named labels in different libraries cannot collide.

## Try it

Open `example/parameters/controls.sculpt.ts` in `npx tsculpt dev`:

- On `withCurve`, toggle **Show curve** and watch **Curve radius** move from conditional to active.
- Switch to the `block` export: curve controls appear disabled, and curve-sampling globals disappear.
- Set **Curve radius** below **Wall thickness**: validation reports the failing relationship and the last valid mesh stays.

## See also

- [Parameter controls](./parameter-controls.md)
