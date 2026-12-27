# Design

## Context

Moving bodies may fuse in the first layers or trap supports. Integration points include the optional manufacturing library and viewer diagnostics. Prerequisites include add-assembly-checks and add-print-joints.

## Goals / Non-Goals

Provide print-in-place mechanisms through reusable public interfaces. Keep existing unconfigured models working. Avoid special cases tied to one example or printer.

## Decisions

Keep independent body IDs and specify rotational or linear travel limits. Sweep the clearance envelope over the full interval.

Evaluate the build plane with first-layer expansion and test removal corridors for sacrificial material.

Expose measurements in the part frame and test the same assembly in a rotated build frame. Keep calibration scoped to the current evaluation.

## Risks / Trade-offs

A support cannot leave the joint. The operation must flag its location and the blocked removal path. Test this alongside the success path before enabling the public interface.
