# Design

## Context

After surfaces, extend globals.ts, tessellation.ts and the parameter workspace. The current count floor protects maximum chord length but can allow minimum length to undo accuracy. Adaptive extrusion has separate endpoint-based logic.

## Goals / Non-Goals

Provide a pure resolver shared by UI, worker and CLI. Leave section discovery and target registration to modules. Preserve mesh-native operations and numerical robustness thresholds.

## Decisions

### Resolve intent before defaults

Keep an explicit key mask alongside resolved values. Layer compatibility defaults, target suggestions, project profile, explicit configuration and temporary output values, enforcing locks throughout. Validate after merging. Existing low-level disabled sentinels keep their semantics. Reject invalid profile input before saving. Keep the existing preview/final API as adapters.

Offer Standard first when opting into named quality. Start Draft, Standard and Fine at 0.15, 0.05 and 0.025 model units of deviation with 20, 10 and 5 degrees respectively. Convert to radians once. Use automatic edge limits and retain grain as a compatibility baseline. Custom starts from the effective values. Benchmark these candidates before release because grain can dominate.

### Protect accuracy

For regular sampling take the maximum required count across structural and hard bounds, then add grain density subject to the preferred minimum. Apply equivalent checks to geodesic levels and adaptive intervals. Refine closed and variable-speed paths using interior samples and sampler-specific bounds. Report unresolved limits before unbounded recursion or allocation. Explicit counts keep precedence and expose bypassed constraints. Preserve shared boundaries. Measure newly sampled geometry only, since downstream operations inherit approximation.

### Isolate preview

Full uses the reference snapshot. Fast uses coarser sampling on unlocked automatic controls. Automatic uses Fast during edits and restores Full when idle. Include resolved settings and purpose in cache keys and discard late revisions. Retain old local preview and final overrides in separate compatibility slots with visible reset. Never write these into shared configuration implicitly.

## Risks / Trade-offs

Denser conflicting cases → report the relaxed preference and compare runtime, memory, triangle counts and deviation. Existing geometry without conflicts must pass baseline fixtures.

## Migration Plan

Ship the resolver and compatibility fixtures before switching samplers and hosts. Keep unprofiled models on existing defaults. Allow switching off named profiles without rewriting source files.
