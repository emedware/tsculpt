# Design

## Context

Oversized solids need registration without exceeding the printer envelope. Integration points include the optional manufacturing library and viewer diagnostics. Prerequisites include add-print-joints and add-build-orientation.

## Goals / Non-Goals

Provide build-volume splitting through reusable public interfaces. Keep existing unconfigured models working. Avoid special cases tied to one example or printer.

## Decisions

Search candidate cut planes in build coordinates and reserve space for registration keys, fit offsets, glue channels and bed margins.

Cap each cut, pair opposing keys and store inverse assembly transforms and individual print transforms.

Expose measurements in the part frame and test the same assembly in a rotated build frame. Keep calibration scoped to the current evaluation.

## Risks / Trade-offs

No allowed split clears protected regions. The operation must report the obstructing constraints without emitting partial pieces. Test this alongside the success path before enabling the public interface.
