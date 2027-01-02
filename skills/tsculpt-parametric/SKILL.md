---
name: tsculpt-parametric
description: "Add tsculpt parameter controls, configuration presets, batch variants, Decimal ranges, named inputs and CLI overrides, or debug invalid parameter combinations. Use for control parameters that drive size, tessellation (grain/tolerance/maxEdgeLength), curves, lofts, and fillets."
---

# Expose editable tsculpt dimensions

Look up signatures, option types, and methods in the local [tsculpt API reference](../tsculpt-modeling/api-reference.md).

Use safe identifier property names and numeric defaults in the exported function parameter; the case-sensitive input property path is the control identity. Read viewer captions from the first JSDoc summary line (additional prose supplies help; undocumented fields display the identifier). Place `// @group Dimensions` above related inputs. Reusable field defaults can be declared once with `parameterBucket({...})`, applied to a root rest (`...root`) or a named input (`board`), and projected with `.pick('length','width')`; `.defaults` and `typeof bucket.Input` expose runtime defaults and partial input types. Derive radii, offsets and wall thicknesses inside the function. Validate coupled constraints in code. Type assertions alone cannot enforce runtime ranges.

Within a sculpt file, identical property paths share a model value across exports; root `x` and nested `target.x` are independent even with identical captions, and moving a field into another object deliberately changes its path. Give shared declarations matching defaults, types, bounds, choices and units. Use different paths for independent controls. CLI JSON uses the same nested object shape as the function input, for example `--params '{"rodDiameter":19}'` or `--params '{"target":{"x":2}}'`. Generation controls such as `grain` have their own viewer settings.

Register module defaults once with `registerGlobalParameters(moduleId, defaults)`; numeric assertions or a named interface/type alias carry bounds and JSDoc supplies captions. Operations read the returned typed reader instead of function arguments. Direct TypeScript callers use `withGlobalParameters(reader, { width: 25 }, fn)` (or `withGlobalParametersSync`) for typed partial overrides; wrong field types and unknown keys fail type checking. Project `defaultParams` can use `{ model: {...}, globals: { '<module-id>': {...} } }`; inline `--params` remains model-only and always validates against the declared schema.

Portable parameter documents (version 2) save and replay a whole configuration — or one bucket — in YAML or JSON: `model` is nested by input property path, `globals` by module identity then identifier path. Partial model documents merge per leaf and layer resolution exposes the winning source per path. Use the viewer **Save…/Load…** or `tsculpt compile … --params-file rack.yaml [--save-params effective.yaml]`; an inline `--params` override beats the file, which beats project `defaultParams`. Loading is atomic: duplicate/unknown keys, captions used as keys, literal dotted keys, bad versions, tags, non-finite numbers and unsafe keys fail with the document and property path and leave prior settings/output untouched, on separate atomic paths for geometry vs. settings.

Reusable presets and batch variants (version 2) layer named partial presets above profiles and below the document: `--presets-file presets.yaml --preset pla --lock model:clearance` composes ordered parents-first presets (locked fields — document `locks` or per-field viewer locks / CLI `--lock` — keep their values and are listed as visible skips; invalid locked values are skipped before validation, like the CLI), and `--batch --out-dir out` expands finite axes or explicit variants over the selected exports with full preflight (preset cycles, incompatible values including module globals, export existence and duplicate output names all fail before any evaluation or write, naming the offending combination and writing nothing). A `manifest.json` maps each successful output (repeatable plan order) to its variant, axes, export, resolved values and winning layer per field; per-variant evaluation failures are reported by name while the others still compile. The viewer **Presets…/Apply** workflow mirrors this, with per-field locks, compare/reset, and an opt-in *Restore last-used* history scoped to the file and schema version (enabling it after editing snapshots the current overrides immediately); the CLI never reads that viewer history, so headless builds depend only on project, presets, document and inline layers.

Control parameters reach every modeling choice, not just sizes: pass them into curve/primitive `segments`, contour `simplify(tolerance)`/`fillet(radius, segments)`, `loftSolid` anchors/seam twist (and keyed hole records), keyed mating `features`, and keyed or positional fillet radius stations, plus mesh `smooth`/`decimate` targets. Tessellation is likewise parametric, but where the values come from differs by host. The dev viewer exposes generation controls (`grain`, `tolerance`, `angleTolerance`, `minEdgeLength`, `maxEdgeLength`; see [primitives](../tsculpt-primitives/SKILL.md)) that apply to preview evaluation, and preview computations are cached across parameters and invalidated when a generation value they read changes, so changing a viewer control re-derives sampling on the next preview. CLI `compile` does not apply viewer generation settings: a compiled export uses the sculpt's defaults (factory generation values / `tsculpt.config.json` parameters) plus any controls scoped in code with the public `withGlobals(async () => { ... }, {grain, maxEdgeLength, ...})` (nested calls merge over the enclosing scope and restore on exit; under the Node CLI, concurrent top-level and nested scopes serialize correctly. Browser hosts lack async-local context: a standalone root supports ordinary public overrides entered synchronously or after an await directly at the generation entry, and same-parent siblings serialize; for deeper asynchronous overrides after a suspension use the immediate callback handle's `parent.withGlobals(...)` form, and independent hosts entering during a scope should use `withDiagnostics` or an unbound root wrapper. Scoped work started during sculpt module initialization is tracked and awaited automatically by CLI, worker and Press hosts, including suspended scopes, so module-scope overrides need no top-level `await`), returning geometry or lazy `Computed` chains from `fn`; TSculpt hosts resolve returned geometry inside the owning scope automatically. So preview and CLI tessellation match only when the same values are set in code (or explicit `segments` are used); do not tune density in the viewer and assume `--params` keeps it. Do not cache a resolved mesh or sampled contour across parameter values inside the sculpt; rebuild it from the current parameters each evaluation so edits, CLI `--params`, and preview refreshes all take effect. Verify exports with the CLI, not just the viewer.

Compile defaults, both valid ends and an invalid combination. Try `--params '{"outerDiameter":30,"bore":10}'` and verify the XY envelope approaches 30 within tessellation tolerance; the envelope approaches that bound at the sampling density fixed before the operation, so use a finer `grain` or explicit `segments` if a tighter bound is needed. A bore equal to the outer diameter must fail. Also exercise `--params-file` with a matching YAML/JSON pair and a duplicate-key document (must fail atomically with the path, no output replacement).

## Working example

Save as `src/part.sculpt.ts` in the project and run `npx tsculpt compile src/part.sculpt.ts -f stl -o part.stl`. Use a fresh filename when needed.

```ts
import { type Decimal, cylinder, mesh } from 'tsculpt'

export default function spacer({
  // @group Dimensions
  /** Outer diameter */ outerDiameter = 20 as Decimal<5, 80>,
  /** Bore */ bore = 6 as Decimal<1, 50>,
} = {}) {
  if (!(bore > 0 && outerDiameter > bore)) throw new Error('Require 0 < bore < outer diameter')
  const body = cylinder({ radius: outerDiameter / 2, height: 8 })
  const tool = cylinder({ radius: bore / 2, height: 10 })
  return mesh`${body} - ${tool}`
}
```
