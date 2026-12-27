# Design

## Context

A nominal drill diameter omits tool clearance and insert support. Integration points include the optional manufacturing library and viewer diagnostics. Prerequisites include add-assembly-checks and add-hole-features.

## Goals / Non-Goals

Provide fasteners through reusable public interfaces. Keep existing unconfigured models working. Avoid special cases tied to one example or printer.

## Decisions

Define editable axial hardware envelopes, pocket depths, pilot dimensions and insertion directions. Build recesses through the hole and pattern APIs where applicable.

Subtract tool and hardware envelopes virtually for clearance checks and sample remaining wall around seats.

Expose measurements in the part frame and test the same assembly in a rotated build frame. Keep calibration scoped to the current evaluation.

## Risks / Trade-offs

The driver intersects a neighboring wall. The operation must identify the blocked tool path and seat. Test this alongside the success path before enabling the public interface.
