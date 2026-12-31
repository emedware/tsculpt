# Design

## Context

A closed shell may retain material despite a valid mesh. Integration points include the optional manufacturing library and viewer diagnostics. Prerequisites include add-shell-hollow and add-hole-features.

## Goals / Non-Goals

Provide hollow-part drainage through reusable public interfaces. Keep existing unconfigured models working. Avoid special cases tied to one example or printer.

## Decisions

Classify connected voids and trace paths to the exterior in build orientation. Locate low drain and high vent candidates for each pocket.

Check forbidden surfaces and remaining material around cuts, then recompute connected paths and residual pockets.

Expose measurements in the part frame and test the same assembly in a rotated build frame. Keep calibration scoped to the current evaluation.

## Risks / Trade-offs

All candidate sites violate wall limits. The operation must retain the source and report the trapped chamber. Test this alongside the success path before enabling the public interface.
