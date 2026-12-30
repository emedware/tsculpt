# Design

## Context

ConstraintSystemBase.solve commits converged values even with remaining freedom and preserves previous values on conflict. checkAssemblyPath returns collision and unresolved results without throwing. EntryViewer hides the canvas on renderError. The internal debug assertion object serves developer integrity checks.

## Goals / Non-Goals

**Goals**

Surface actionable findings by default across CLI, viewer and Press. Preserve report access and let models inspect expected failures.

**Non-Goals**

No changes to solvers, sampling, repair, validation thresholds or UI export policy. No interception of arbitrary console output or mandatory validation pass.

## Decisions

1. Bind a collector to each evaluation from module execution through awaited geometry and requested checks. Inject bound helpers and report producers through the sculpt API. Pass the sink through nested calls and resolve it at solve time for reused systems. Keep the internal debug object separate. A shared mutable collector would mix concurrent models.
2. Append ordered serializable records with severity, stable code, source, message and optional small details. Emit once at each public check boundary. Internal samples, wrapper calls and cached report reads must avoid duplicate emission. Retain separate user calls. Outside managed evaluation leave automatic reporting inactive.
3. Map statuses explicitly per spec. Apply optional diagnostics mode at the public call boundary. Use warn for intentional conflict and travel demos so docs checks can still compile them. Use info for useful measurements. Preserve exceptions for malformed inputs.
4. Send records with the existing request identity on success and failure. Show highest severity, counts and expandable messages in a separate accessible status area. Discard stale responses using render identity. Keep renderError for actual failures.
5. Collect through computation before CLI output writes. Print findings to stderr and fail on errors. Buffer or stage outputs if computation and writing currently interleave. Immediate throws would lose subsequent findings and usable previews.

## Risks / Trade-offs

- Existing exploratory models may fail CLI builds. Document per-call migration and test the packaged CLI before rollout.
- Repeated probes can overwhelm the status area. Collapse details by default and let callers silence probes.
- An unresolved path still permits compilation. Clearly label uncertainty and document explicit assertion of report.ok for stricter models.
