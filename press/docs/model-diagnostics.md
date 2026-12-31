# Model diagnostics

Model diagnostics report findings from an evaluation with a stable severity, code, source and message. Automatic producers cover geometric constraint solves, assembly checks, explicit mesh validation and manufacturing compensation warnings; models can add their own findings with the `info`, `warn` and `error` tagged templates and `assert(condition)`.

## Author helpers

```ts
import { assert, box, error, info, v3, warn } from 'tsculpt'

export default function part({ Width = 20 } = {}) {
  assert(Width > 0).error`Width must be positive (got ${Width})`
  assert(Width >= 5).warn`Thin parts may be fragile`
  warn`Width ${Width} mm is below the recommended value`
  info`Building part with width ${Width}`
  error`Hard maximum reached at Width ${Width}`
  return box({ radius: v3(Width / 2, 5, 2) })
}
```

- `info`, `warn` and `error` are tagged templates accepting interpolation values; they record `info`, `warning` and `error` findings respectively.
- `assert(condition)` returns those same reporting functions when the condition is falsy and shared no-op tags when it is truthy. Use `assert(condition).error`, `assert(condition).warn` or `assert(condition).info`.
- The helpers never throw and never change the returned geometry. Ordering follows execution order, including across awaits; interpolation expressions still evaluate for truthy assertions.
- Findings are collected only inside a managed evaluation (CLI compile, worker render, Press demo or `withDiagnostics`). Outside one, the helpers are inert; standalone library calls keep their report and exception behavior.

Each finding has `severity` (`'error' | 'warning' | 'info'`), `code`, `source`, `message` and optional `details`. User tags use the codes `model-info`, `model-warn` and `model-error` with matching sources.

## Automatic producers

| Producer | Condition | Severity | Code | Details |
| --- | --- | --- | --- | --- |
| Constraint solve | Conflict; last valid solution retained | error | `constraint-conflict` | conflicting and violated constraints, `committed: false` |
| Constraint solve | Underconstrained | warning | `constraint-underconstrained` | `degreesOfFreedom` |
| Assembly check | Collision | error | `assembly-collision` | obstacle id, pose, pose t, signed gap in mm, tolerance extreme |
| Assembly check | Unresolved travel intervals | warning | `assembly-unresolved` | unresolved intervals, pose spacing, uncertainty in mm |
| Mesh validation (`analyze()`) | Non-printable geometry or issues | error | `mesh-invalid` | printability and issue counts |
| Manufacturing compensation | Duplicate slicer declaration | warning | `duplicate-slicer-compensation` | reported warning code |

Solved constraints, clear travel, intentional press contacts, printable meshes and warning-free compensation stay quiet. Repeated reads of a cached manufacturing report within one evaluation emit its warning once; each separate evaluation reports its own findings.

## Per-call modes

Every automatic producer accepts a `diagnostics` mode:

- `'auto'` (default) reports the documented severities.
- `'warn'` caps errors at warning severity while keeping the message and details.
- `'silent'` suppresses automatic findings from that call.

```ts
const report = system.solve({ diagnostics: 'warn' })
const assembly = checkAssemblyPath({ ..., diagnostics: 'warn' })
const stats = mesh.analyze({ diagnostics: 'silent' })
const compensated = applyManufacturingCompensation(mesh, profile, { diagnostics: 'silent' })
```

The same modes work on `createConstraintSystem({ ..., diagnostics })`, the computed `solveConstraints({ ..., diagnostics })` options, and `compensateMesh(mesh, profile, { diagnostics })`. Invalid modes throw before producing a report or geometry.

## Consumers

### CLI

Geometry-producing commands accept `--verbose <info|warn|error>` (default `warn`). The CLI prints findings at or above the selected threshold to stderr as `severity: message (source/code)`. Any error finding rejects the compile, leaves geometry output absent or untouched and exits nonzero after printing all findings. Warning and info findings keep the compile successful and still write the requested output. JSDoc notes are static documentation and are never printed to stderr at any verbosity.

### Viewer and Press demos

EntryViewer shows model diagnostics inside the **Status** section of the parameters sidebar, above mesh statistics, with severity counts on the Status header and details listed only when the section is expanded. The diagnostics subsection is hidden when there are no findings, Status expands automatically when a new error appears, and a small clickable warning/error indicator stays in the viewport while the sidebar is hidden. Press demos show an expandable status containing error, warning and info counts with each finding's message, source and code. Rendering diagnostics errors keep the geometry visible; a genuine render exception shows the error view with any diagnostics attached at failure. Cancelled, stale and superseded renders do not replace the displayed findings.

Viewer export checks the actual output evaluation for error findings before creating a download, including reused geometry and preset or final-grain rerenders. Warnings allow export, recoverable preview errors block export while remaining visible in Status, and export-specific errors are reported without creating a download.

### Scripts and advanced scopes

Ordinary models manage no context. Export ordinary functions or return geometry, lazy `Computed` chains or awaited operations; CLI, worker and Press keep the owning generation and diagnostic scopes live through implicit geometry resolution, automatic checks and framework-managed branches, including failures and cancellation. Do not pass scopes into sculpt exports, parameters, geometry or helpers.

A free `withDiagnostics(fn)` starts one independent root evaluation and supplies its `DiagnosticScope` to the callback. Zero-argument callbacks remain valid. `scope.withDiagnostics(fn)` preserves the globals binding, shares the collector and returns an ordered snapshot of the shared report so far. Each globals callback receives a distinct `DiagnosticScope` bound to that exact generation node and the shared collector; its handle expires when that callback settles while its parent remains active.

`scope.withGlobals(fn, overrides)` and `scope.withGlobalsRoot(fn, overrides)` create a child globals scope whose exact parent is that handle's generation node (or a generation entry for a root handle) and supply a new child handle to the callback. Ordinary public `withGlobals(...)` overrides keep working synchronously and after await directly at a generation entry, merging over the enclosing values and restoring on exit.

```ts
import { assert, box, v3, withDiagnostics, withGlobals } from 'tsculpt'

const { value, diagnostics } = await withDiagnostics(async (scope) => {
  assert(false).error`root finding`
  await Promise.resolve()
  const nested = await scope.withDiagnostics(async (childScope) => {
    assert(false).error`nested finding`
    return 'nested value'
  })
  const part = await scope.withGlobalsRoot(async (owned) => {
    await Promise.resolve()
    return owned.withGlobals(async () => box({ radius: v3(2, 3, 4) }), {
      maxEdgeLength: 1,
    })
  }, { grain: 0.5 })
  return { nested: nested.value, part, nestedDiagnostics: nested.diagnostics }
})
```

For deeper asynchronous overrides after a suspension, use the immediate callback handle; a further free call inside an override is not a portable descendant request:

```ts
await withGlobals(async (parent) => {
  await Promise.resolve()
  return parent.withGlobals(async (child) => {
    await Promise.resolve()
    return child.withGlobals(run, { maxEdgeLength: 0.25 })
  }, { maxEdgeLength: 0.5 })
}, { grain: 0.25 })
```

Same-parent siblings, ordinary or bound, serialize on that parent's child semaphore whether simultaneous or delayed. Descendants use their own parent's semaphore and never wait on an ancestor-held lock. Calls on an expired root or child handle reject with `DiagnosticScopeExpiredError` before running user code, changing globals or appending findings; closing a child does not close its parent.

Managed scopes started while a sculpt module initializes (module-scope `withGlobals`, `withGlobalsRoot` or owned `scope.withDiagnostics`) are tracked automatically. CLI, worker and Press hosts await that initialization work, including suspended work and nested scopes it spawns, before exports, metadata or the first render use the module. Authors therefore do not need a top-level `await` (which the production browser build cannot emit) or throwaway returned values to keep module-scope overrides. Initialization findings are reported once as file-wide feedback and keep the normal error or advisory handling; initialization rejections fail the first requesting module load with the collected findings, and a later independent request retries cleanly. Work started after module initialization closes remains detached and unsupported.

A thrown failure carries its collected findings on the error's `diagnostics` property without discarding nested findings, and every exit restores globals, closes ownership and releases the evaluation turn. Native async-context hosts keep independent evaluations isolated across awaits. Browser fallback has no async-context primitive: independent roots and standalone globals entries share one evaluation turn per module binding, acquired before globals locking and held through completion. Owned children never reacquire that turn or a globals lock held by their parent. Ordinary post-await overrides in fallback target the stable generation entry, not the most recently active override. Independent hosts entering during a globals scope use a fresh `withDiagnostics` or unbound `withGlobalsRoot`, not public `withGlobals`. Never await a new independent root from inside a fallback root; use the owned scope methods for nesting.

Module initialization tracking uses the same evaluation turn and ownership rules; browser fallback binds each initialization session to the active owner/collector and serializes concurrent module initialization per owner so imports cannot steal each other's registrations.

Awaited timers and promise continuations are managed. Detached, unawaited user callbacks outliving evaluation have no attribution guarantee; explicit expired handles still reject. The fallback turn serializes only evaluation ownership in that binding; separate metadata and analysis workers, unrelated RPCs and parallel branches inside an owned evaluation continue independently.

## Try it

The constraints example (`example/features/constraints.sculpt.ts`) calls `info` for its measurement summary and uses `warn` mode for its intentional conflict export; the Press constraints demo (`press/demos/constraints.sculpt.ts`) reports its valid default solve with `info`. The travel example and Press demo use `warn` mode for their intentional collision.

<<< @/demos/diagnostics.sculpt.ts

<Demo name="diagnostics" />

Deferred lazy geometry collection is implicit: the model returns a `Computed` chain without forcing resolution, and the host keeps the evaluation scope live through that resolution.

<<< @/demos/deferred-diagnostics.sculpt.ts

<Demo name="deferred-diagnostics" />

- [Geometric constraints](./geometric-constraints.md)
- [Assembly checks](./assembly-checks.md)
- [Validation](./mesh-validation.md)
- [Manufacturing profiles](./manufacturing-profiles.md)
