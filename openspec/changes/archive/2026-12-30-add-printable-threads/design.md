# Design

## Context

Cylinder offsets cannot control helical flank gaps. Integration points include the optional manufacturing library and viewer diagnostics. Prerequisites include add-mating-fits and add-guided-sweep.

## Goals / Non-Goals

Provide threads through reusable public interfaces. Keep existing unconfigured models working. Avoid special cases tied to one example or printer.

## Decisions

Construct paired helical sections with lead equal to pitch times start count. Phase starts evenly and reverse angular advance for left-handed threads.

Offset flanks along their normals, trim runouts and lead-ins, and sample paired sections at matching angles.

Expose measurements in the part frame and test the same assembly in a rotated build frame. Keep calibration scoped to the current evaluation.

## Risks / Trade-offs

The chosen clearance erases the crest. The operation must report the conflicting profile dimensions and reject the pair. Test this alongside the success path before enabling the public interface.
