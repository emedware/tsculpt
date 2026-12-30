# Design

## Context

ConstraintSystemBase.solve commits converged values even with remaining freedom and preserves previous values on conflict. checkAssemblyPath returns collision and unresolved results without throwing. EntryViewer hides the canvas on renderError. The internal debug assertion object serves developer integrity checks.

## Goals / Non-Goals

**Goals**

Surface actionable findings by default across CLI, viewer and Press. Preserve report access and let models inspect expected failures.

**Non-Goals**

No changes to solvers, sampling, repair, validation thresholds or UI export policy. No interception of arbitrary console output or mandatory validation pass.

## Decisions

1. Bind one collector per independent evaluation from module execution through awaited geometry and requested checks. Share it by explicit ownership at evaluation boundaries only (below). Helpers and automatic producers resolve the bound sink at emission time, including for reused systems. Keep the internal debug object separate.
2. Append ordered serializable records with severity, stable code, source, message and optional small details. Emit once at each public check boundary. Internal samples, wrapper calls and cached report reads must avoid duplicate emission. Retain separate user calls. Outside managed evaluation leave automatic reporting inactive.
3. Map statuses explicitly per spec. Apply optional diagnostics mode at the public call boundary. Use warn for intentional conflict and travel demos so docs checks can still compile them. Use info for useful measurements. Preserve exceptions for malformed inputs.
4. Send records with the existing request identity on success and failure. Show highest severity, counts and expandable messages in a separate accessible status area. Discard stale responses using render identity. Keep renderError for actual failures.
5. Collect through computation before CLI output writes. Print findings to stderr and fail on errors. Buffer or stage outputs if computation and writing currently interleave. Immediate throws would lose subsequent findings and usable previews.

## Evaluation ownership

- Export `DiagnosticScope` and accept `withDiagnostics<T>(fn: (scope: DiagnosticScope) => MaybePromise<T>): Promise<DiagnosticsResult<T>>`. Existing `withDiagnostics(() => ...)` remains valid. The free function starts a fresh root on every host. For nesting use `scope.withDiagnostics(fn)` with the same callback/result shape, synchronously, after await or from an awaited timer closure. It returns the value and an ordered snapshot of the shared report so far. Await children before returning; reject use of an expired scope. Never await a new independent root from the root holding the fallback turn.
- Keep `withGlobals(fn, overrides)`, `scope.withGlobals(fn, overrides)` and the host `withGlobalsRoot` path returning `Promise<T>`. Each globals callback receives a distinct `DiagnosticScope` bound to that exact generation node and the shared collector; zero-argument callbacks remain valid. `scope.withDiagnostics` preserves the globals binding. Expire each callback handle on settlement, not just root exit. Reject expired operations with `DiagnosticScopeExpiredError` before invoking user code or changing globals; recheck after waits. Closing a child does not close its parent.
- Standalone globals entries create an owner. During a generation entry (standalone, model execution or module initialization), ordinary free overrides work even after await; retain synchronous implicit nesting. In fallback capture the synchronous parent at invocation or otherwise target the stable generation entry, not the most recently active override. Establish that entry explicitly around host model/module execution. An independent host entering during a globals scope uses fresh `withDiagnostics` or unbound `withGlobalsRoot`, not a public child override.
- For a deeper override after suspension use the immediate callback's handle: `withGlobals(async parent => { await prepare(); return parent.withGlobals(async child => { await prepare(); return child.withGlobals(run, c) }, b) }, a)`. A further free call after suspension inside an override is not a portable descendant request. Serialize all same-parent overrides (ordinary or bound, simultaneous or delayed) on that node's child semaphore. Descendants take their own parent's child semaphore, never the one guarding their parent. Resolve bound parents by handle, never by active-stack depth, sink or timing. Do not pass handles into sculpt exports, generation parameters, modeling functions, geometry or helpers.
- In CLI, worker render and Press, bind globals to the evaluation owner and ensure ordinary model overrides also work during module initialization. Pass ownership explicitly into worker `readModule`; metadata initialization without an owner runs independently. Do not use `currentDiagnosticSink()` to decide ownership or await a module promise queued behind its own consumer. Preserve initialization findings once and existing cache invalidation.
- CLI, worker and Press must resolve returned geometry inside the owning generation and diagnostic scopes, not just await the export. Use the normal `resolveComputable` path or equivalent through lazy chains and implicit conversions. Join all framework-started evaluation branches and requested checks before final reporting, including on rejection or cancellation (drain or cancel and settle siblings). Do not require authors to force computation. Preserve emission order and report deferred failures before CLI writes or preview publication.
- Awaited timer and promise continuations are managed. Only detached user work outliving the evaluation is unsupported; ordinary helpers there have no attribution guarantee. Explicit expired handles still reject. Remove global scheduler patches for detached callbacks; do not infer provenance by intercepting timers or promises.
- Keep native async-context isolation where available. In fallback, route every independent entry (including standalone globals) through one turn per shared binding **before** taking the globals semaphore. Bind through awaited completion; owned children never reacquire the root turn or a globals lock held by their parent. Preserve diagnostics once on errors; restore globals, close ownership and release the turn in `finally`. Remove stack probes, marker names, sync-depth and active-collector guesses for diagnostic ownership.
- Restrict the turn to work requiring that binding. No client-wide, pool-wide or RPC-wide queue. Keep render, metadata and analysis workers independent (`src/client/lib/source.ts`); `analyzePack`, unrelated RPCs and parallel computation branches do not acquire evaluation turns. Test progress with gates, not elapsed-time comparisons.

## Risks / Trade-offs

- Independent fallback roots sharing a binding can wait for a slow evaluation. Explicit nesting avoids self-wait; document migration from implicit nested `withDiagnostics` in the advanced API, not in ordinary model examples.

- Existing exploratory models may fail CLI builds. Document per-call migration and test the packaged CLI before rollout.
- Repeated probes can overwhelm the status area. Collapse details by default and let callers silence probes.
- An unresolved path still permits compilation. Clearly label uncertainty and document explicit assertion of report.ok for stricter models.
