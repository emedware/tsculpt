# Model diagnostics migration checklist

Audit of model-facing console output, validation reports and recoverable failures across core, runners, examples and Press.

## Migrated to diagnostics

- `example/features/constraints.sculpt.ts`: measurement `console.warn` replaced by `info`; intentional conflict export solves with `diagnostics: 'warn'`; conflict setup guarded with `assert`.
- `press/demos/constraints.sculpt.ts`: measurement `console.warn` replaced by `info`; default export stays a valid solved demo.
- `example/manufacturing/travel.sculpt.ts`, `press/demos/travel.sculpt.ts`: summary `console.warn` replaced by `info`; intentional collision check uses `diagnostics: 'warn'`.
- Core constraint solves, assembly checks, `analyzeGeometry`/`mesh.analyze` and `applyManufacturingCompensation`: automatic diagnostics at the public call boundary; internal probes and cached report reads suppressed or deduplicated per evaluation.
- Evaluation scope lifetime: CLI, worker and Press resolve returned geometry (including lazy `Computed` chains) inside the owning generation and diagnostic scopes, join framework-managed branches before reporting/releasing ownership, and restore settings on failure; detached unawaited user callbacks outliving evaluation are unsupported for attribution.
- Intentional analysis probes in `example/features/mesh-resolution.sculpt.ts`, `example/features/deformation.sculpt.ts`, `example/features/local-edits.sculpt.ts` and `press/demos/deformation.sculpt.ts` pass `{ diagnostics: 'silent' }` so they remain runnable without emitting validation errors; their console reports remain in the deferred list below.
- `src/cli/compiler.ts`: evaluation findings printed to stderr; error findings gate geometry writes; module initialization and scene evaluation run inside explicit owner-bound globals scopes.
- `src/worker/vite.worker.ts`: render owns its diagnostic scope and passes ownership explicitly into module loading; metadata loading without an owner runs independently and preserves initialization findings once; analysis stays outside the evaluation turn.
- `src/worker/workerRef.ts`, `src/client/lib/worker-manager.ts`, `src/client/components/EntryViewer.vue`, `press/.vitepress/theme/components/Demo.vue`: findings transported with results/failures and shown in expandable status; Press evaluation uses explicit owner-bound globals scopes.

## Internal logs (kept as logs)

- `src/cli/commands/compile.ts`: `Compilation failed:` process diagnostic for CLI users.
- `src/worker/workerRef.ts`: worker error `console.error` (host debugging, not model output).
- `src/client/components/EntryViewer.vue`: preview analysis warning and repair failure log for internal client failures.
- Algorithm/backend internal `console.warn`/`console.debug` in `src/algorithms/*`, `src/core/ts/debug.ts` integrity failure logs, and `src/cli/config.ts` config warnings: developer/configuration diagnostics, not model findings.

## Model-facing logs deferred to a later migration

These examples and demos still call `console.warn`/`console.log` for measurements or reports; they remain runnable and are not part of the constraint/travel migration:

- `example/features/deformation.sculpt.ts`, `example/features/draft.sculpt.ts`, `example/features/extrude-to-face.sculpt.ts`, `example/features/local-edits.sculpt.ts`, `example/features/mesh-resolution.sculpt.ts`, `example/features/nurbs.sculpt.ts`, `example/features/patches.sculpt.ts`, `example/features/patterns.sculpt.ts`, `example/features/repair.sculpt.ts`, `example/features/selection.sculpt.ts`, `example/features/stitching.sculpt.ts`, `example/features/sweep.sculpt.ts`.
- `press/demos/deformation.sculpt.ts`, `press/demos/pattern.sculpt.ts`, `press/demos/selection.sculpt.ts`.
- Internal geometry helper warnings (e.g. CSG fallback logs) are provider diagnostics and stay logs.
