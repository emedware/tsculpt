# Tasks

## 1. Dispatch

- [ ] 1.1 Record Chromium baselines for startup, single edits and bursts in docs/benchmarks.md. Verify traces distinguish queue, worker, cog and first updated frame.
- [ ] 1.2 Gate dispatch on merged parameters. Assert one initial render with defaults, overrides and parameterless entries.
- [ ] 1.3 Coalesce queued edits per viewer. Test A/B/C dispatch, stale errors, navigation, cleanup and immediate export of C.

## 2. Presentation

- [ ] 2.1 Split analysis from transfer. Test delayed and failed analysis, matching export warnings, repair and intact buffers.
- [ ] 2.2 Delay the cog with a continuous wait timer. Verify 99/100 ms boundaries, replacement, failure and unmount using fake clocks.
- [ ] 2.3 Extend e2e/preview-pipeline.spec.ts with controlled slow renders and verify the prior mesh stays visible and the final STL matches the latest edit. Repeat the documented trace.
