# Sculpt demo inventory

Each row lists a demo still to be done. Paths are relative to [example/](../example/). Remove a row once its feature and demo ship.

- Keep examples short and self-contained. Use labeled controls with safe ranges, public operations and named exports for meaningful variations. Include any required local assets and their licenses.
- Register each demo as an integration fixture. Compile every geometry export at defaults and valid boundary values. Check the observable result below, including dimensions, topology or diagnostics as appropriate. Test intentional errors separately.
- Exercise interactive controls in the viewer. For CLI and configuration demos, check equivalent viewer and CLI results and include reproducible commands. For performance claims, use the [parity protocol](../press/docs/benchmarks.md#parity-protocol).

The [feature demo specification](specs/feature-demos/spec.md) records shipped feature demos. The [integration demo plan](changes/archive/2026-12-31-add-integration-demos/proposal.md) combines features in the shipped integrated examples below.

## Shipped integrated examples

| Integrated example | What to verify |
|---|---|
| [`coat-rack.sculpt.ts`](../example/coat-rack.sculpt.ts) | Shared rod diameter, matching sockets and hooks, and performance parity with direct construction. |
| [`electronics-enclosure.sculpt.ts`](../example/electronics-enclosure.sculpt.ts) | PCB fit, lid fastening, buttons, optional gasket and printable part placement. |
| [`articulated-arm.sculpt.ts`](../example/articulated-arm.sculpt.ts) | Pivot alignment, clearance and interference throughout motion. |
| [`duct-manifold.sculpt.ts`](../example/duct-manifold.sculpt.ts) | Branch connectivity, wall thickness and watertight junctions. |

## Planned

| Demo artifact | OpenSpec change | What to demonstrate and verify |
|---|---|---|
