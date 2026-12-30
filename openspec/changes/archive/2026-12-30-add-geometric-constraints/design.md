# Design

## Context

Independent dimension edits can break relationships between features. Integration points include src/core public and computed geometry APIs. Prerequisites include add-persistent-selection and add-parameter-buckets.

## Goals / Non-Goals

Provide geometric constraints through reusable public interfaces. Keep existing unconfigured models working. Avoid special cases tied to one example or printer.

## Decisions

Represent named constraints as residuals in consistent units. Solve connected groups independently with deterministic seeds and explicit linear and angular tolerances.

Use rank and residual checks to distinguish free degrees of freedom from incompatible constraints. Commit only converged solutions.

Compare a parameter edit against direct mesh construction at equal sampling using press/docs/benchmarks.md. Verify boundary incidence, winding and expected dimensions before timing.

## Risks / Trade-offs

Two dimensions force incompatible lengths. The operation must report the conflicting constraints and keep the last valid solution. Test this alongside the success path before enabling the public interface.
