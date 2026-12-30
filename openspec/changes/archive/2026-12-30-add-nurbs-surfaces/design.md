# Design

## Context

Existing B-spline contours lack rational weights and two-dimensional control nets. Integration points include src/core public and computed geometry APIs. Prerequisites include add-surface-patches.

## Goals / Non-Goals

Provide nurbs and freeform surfaces through reusable public interfaces. Keep existing unconfigured models working. Avoid special cases tied to one example or printer.

## Decisions

Evaluate homogeneous de Boor spans and tensor products from degrees, knots, positive weights and finite controls. Divide by the rational weight at each sample.

Share knot-span edges and refine to generation tolerances. Return contours or sampled patches without retaining analytic surfaces.

Compare a parameter edit against direct mesh construction at equal sampling using press/docs/benchmarks.md. Verify boundary incidence, winding and expected dimensions before timing.

## Risks / Trade-offs

Knot order decreases or weight dimensions differ. The operation must reject the offending axis or weight index. Test this alongside the success path before enabling the public interface.
