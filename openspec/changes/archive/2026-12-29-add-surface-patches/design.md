# Design

## Context

Planar caps cannot span noncoplanar boundaries with controlled tangents. Integration points include src/core public and computed geometry APIs. Prerequisites include add-surface-sewing.

## Goals / Non-Goals

Provide generic surface patches through reusable public interfaces. Keep existing unconfigured models working. Avoid special cases tied to one example or printer.

## Decisions

Use ruled interpolation for paired chains and transfinite interpolation for boundary networks. Constrain the first interior samples using neighboring tangent data.

Lock shared samples during refinement and check boundary position and tangent angle against caller tolerances.

Compare a parameter edit against direct mesh construction at equal sampling using press/docs/benchmarks.md. Verify boundary incidence, winding and expected dimensions before timing.

## Risks / Trade-offs

Two curves disagree at a common corner beyond tolerance. The operation must report the corner and gap without stretching either boundary. Test this alongside the success path before enabling the public interface.
