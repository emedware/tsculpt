# Design

## Context

See `proposal.md` for motivation. Today module initialization is only implicitly bounded by the module loader: a sculpt that starts `withGlobals(...)` at module scope without top-level `await` produces a detached promise. Worker `readModule` awaits `evaluate()` and then reads exports, while CLI `compileMesh` awaits `import(moduleUrl)` and proceeds to descriptor checks and export selection. Both rely on top-level `await` to delay module completion; Vite's default production target cannot emit it.

Diagnostics and globals already have an ownership model in `src/core/diagnostics.ts` and `src/core/globals.ts`: native async-context hosts use async-local storage, browser fallback uses a stable generation entry plus serialized turns, and `trackDiagnosticWork` drains framework-managed promises. Module initialization needs to become a first-class managed lifetime on top of that model, not a second evaluator.

## Goals / Non-Goals

**Goals:**
- Track managed scope work started while a sculpt module is initializing, across worker and CLI hosts, and expose a single module-ready barrier.
- Preserve native/fallback diagnostics isolation, globals restoration, rejection propagation and once-only init findings/notes.
- Remove top-level `await` from the worker gate fixture and keep the production build at its existing target.
- Keep `example/worker-gate-fixture.sculpt.ts` minimal: no throwaway module-init result, `void` discard or redundant top-level await. One deliberate suspension remains only where a worker test must prove pending init tracking; synchronous init coverage stays direct.

**Non-Goals:**
- No new public sculpt-author API for registering initialization; ordinary managed scopes started during module initialization are tracked automatically.
- No support for arbitrary detached callbacks that outlive an evaluation or start after module initialization has settled.
- No change to geometry, tessellation, parameter metadata extraction or Press bundle targets.
- No build-target increase to `es2022` as the fix.

## Decisions

### 1. Add an ambient module-initialization session in core tracking

Hosts open a module-initialization session around dynamic import of a sculpt module. While the session is active, managed scope entries started in that context (`withGlobals`, `withGlobalsRoot`, and `withDiagnostics` as applicable) register their returned promise with the session in addition to existing diagnostic work tracking. After the import settles, the host drains the session until quiescent: newly registered promises spawned by awaited init callbacks are awaited too, and the session closes once no pending work remains. Only then are exports, metadata or renders exposed.

Native async-context hosts carry the session through the existing diagnostic/globals async-local store. Browser fallback cannot use async-local storage, so it binds the session to the active diagnostic owner/generation entry and serializes concurrent module initialization per owner/collector, reusing the fallback turn semantics. A second module import under the same owner cannot steal another initialization's registrations.

Alternative considered: make authors return/export a promise from module initialization. That adds public API, still needs host cooperation and does not remove the escape hatch problem; automatic session tracking matches the existing "no context management for authors" contract.

### 2. Await init work in the host module-evaluation helper, not in the module wrapper

Worker `readModule` and CLI module evaluation share the same sequence: enter the host diagnostic/globals owner, open a module-init session, `import()` the module, drain tracked init work, then inspect exports. The module cache in the worker stores the whole initialized promise so concurrent `entries`, `workspace` and `render` wait on the same barrier. A rejected cache entry is deleted so a later independent request re-evaluates instead of reusing a failed partial module. CLI `importSculptModule` preflight uses the same evaluation helper so batch metadata cannot race a detached init promise; compilation later reports findings through its normal `withDiagnostics` root without duplicating preflight-only collection.

Existing diagnostics capture stays intact: owner-bound render initialization continues to contribute to the render owner's outcome, while no-owner metadata initialization snapshots file-wide diagnostics/notes and attaches them once to the next applicable render. Because init work now settles before export inspection, findings cannot land after the snapshot or escape into a later render.

Alternative considered: only set `build.target: 'es2022'`. Rejected as a workaround: it drops the default browser floor and leaves module-scope async work detached whenever a user omits top-level `await`.

### 3. Track only work started during the active init window

Registration is scoped to the module-init session; work started after the session closes remains subject to today's detached-callback rule. Promise rejections from a tracked init scope are observed by the drain and surfaced through the same error/findings/notes channels as module evaluation failures. Globals restoration remains the scope's own `finally` responsibility, so draining never releases ownership before the scope restores settings.

Alternative considered: rely only on the collector-wide `pending` drain. That would wait eventually but after render/export selection and without a module-ready barrier; it also cannot associate pending work with the specific module import.

### 4. Simplify the worker gate fixture

`example/worker-gate-fixture.sculpt.ts` drops top-level `await`, the `const initOverride` capture and `void initOverride`. Its module-init override becomes a plain tracked `withGlobals` call whose only body is the intentional `assert` finding (with at most one explicit suspension required to exercise pending worker init tracking). The throwaway `'module-init-ok'` value disappears. Core fallback and CLI tests own broad sync/suspended/rejection matrices; the e2e worker gate owns worker-specific ordering and parallelism.

## Risks / Trade-offs

- **Fallback attribution under concurrent imports** → serialize module initialization per owner/collector in browser fallback and key sessions by the active diagnostic owner, never by global mutable state alone.
- **Double-reported init findings/notes** → keep the current owner-bound vs metadata snapshot split and add tests that first render and metadata workspace see each finding/note exactly once.
- **Long-lived or never-settling init work** → existing worker request timeout/restart/cancellation remains the escape hatch; CLI waits like it already does for top-level `await`, with the failure path cleaning the temporary module file.
- **Over-capturing intentional background work started at module scope** → the init session is explicitly bounded to module evaluation and closes once quiescent; documented contract now treats managed scopes started during that window as initialization work.
- **Failed module cached as rejected promise** → remove rejected entries from the worker module cache in the rejection path and test retry after failure.
