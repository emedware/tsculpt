# Design

## Context

Separate male and female recipes drift when dimensions change. Integration points include the optional manufacturing library and viewer diagnostics. Prerequisites include add-assembly-checks.

## Goals / Non-Goals

Provide assembly joints through reusable public interfaces. Keep existing unconfigured models working. Avoid special cases tied to one example or printer.

## Decisions

Generate both members from a keyed cross-section and common insertion frame. Parameterize engagement, lead-in, stop and root relief.

Apply calibrated offsets only to the mating surfaces and verify the approach path against surrounding parts.

Expose measurements in the part frame and test the same assembly in a rotated build frame. Keep calibration scoped to the current evaluation.

## Risks / Trade-offs

A socket blocks insertion. The operation must locate the obstruction and flag the joint as inaccessible. Test this alongside the success path before enabling the public interface.
