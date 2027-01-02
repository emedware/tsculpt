---
title: parameter-workspace
translationPending: true
---

# Parameter workspace

The viewer shows the union of the selected sculpt file's controls — model parameters, reachable built-in generation keys (`tsculpt/generation`), and registered module-global controls keyed by module identity and identifier path — and marks each control by relevance to the selected export:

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

## Scoped updates and module globals

Edits are bound to an immutable parameter snapshot: the preview cache reuses nodes whose recorded reads did not change, discards late results from older snapshots, and never leaks one file's values or grain into another open file or a concurrent export. The viewer applies the **preview** quality profile to dispatched previews (host/locally stored, via `resolveQualityParameters(base, { preview, final }, kind)`); hosts performing final renders apply the **final** profile with the same helper, so the two never leak into each other; explicit per-operation sampling such as `segments` still wins over generation keys.

Module globals are registered once at module load and read through a typed readonly reader:

```ts
import { type Decimal, registerGlobalParameters } from 'tsculpt'

export const defaultGlobals = {
	/** Wall width
	 * @unit mm */
	wallWidth: 2 as Decimal<0.5, 20>,
	/** Enable embossed label */
	showLabel: false,
}

export const reader = registerGlobalParameters(
	'example/plate-lib', // stable module identity
	defaultGlobals
)
```

The declaration defaults are the single metadata schema: named default types (`Decimal<0.5, 20>`, `Integer`, choices) preserve bounds, choices and units, and JSDoc supplies captions/help. A third argument `{ fields: { … } }` supplies the same serializable field descriptors explicitly; packaged JavaScript whose source types are erased must include it. Reads without an active evaluation return declaration defaults; `withGlobalParameters(reader, { wallWidth: 3 }, fn)` (and synchronous `withGlobalParametersSync`) installs validated partial overrides for direct TypeScript callers. Passing the registered reader preserves field types and rejects misspelled keys at compile time. Named interfaces and type aliases on `defaultGlobals` supply field bounds and JSDoc too. Deferred work keeps its evaluation context; nested scopes overlay and independent roots never inherit partial values. Reads are tracked by module + identifier path for dependency invalidation and static relevance.

The viewer identifies globals by structured address (`{ scope: 'global', module, path }`) rather than caption, so identical captions in different modules never collide. Known manufacturing operations contribute per-export reachability for the identifier controls they consume; unrelated controls stay hidden, and a fixed relationship `fit` omits the shared `fit` control. Parameter files store globals under `globals: { '<module-id>': { … } }`; see [Parameter files](./parameter-files.md).

## Try it

Open `example/parameters/controls.sculpt.ts` in `npx tsculpt dev`:

- On `withCurve`, toggle **Show curve** and watch **Curve radius** move from conditional to active.
- Switch to the `block` export: curve controls appear disabled, and curve-sampling globals disappear.
- Set **Curve radius** below **Wall thickness**: validation reports the failing relationship and the last valid mesh stays.

## See also

- [Parameter controls](./parameter-controls.md)
