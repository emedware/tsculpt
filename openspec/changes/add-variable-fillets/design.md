# Design

## Context

Uniform radii cannot blend a thin rib into a larger boss. Integration points include src/core public and computed geometry APIs. Prerequisites include add-persistent-selection and extend-solid-fillet-selection.

## Goals / Non-Goals

Provide variable-radius fillets through reusable public interfaces. Keep existing unconfigured models working. Avoid special cases tied to one example or printer.

## Decisions

Interpolate nonnegative radius stations by chain arc length. Sample adaptive tangent rails using the existing solid fillet machinery.

Share junction trims and test collision envelopes before replacing selected faces.

Compare a parameter edit against direct mesh construction at equal sampling using press/docs/benchmarks.md. Verify boundary incidence, winding and expected dimensions before timing.

## Risks / Trade-offs

Two stations at the same distance prescribe different radii. The operation must reject the conflict with station IDs. Test this alongside the success path before enabling the public interface.
