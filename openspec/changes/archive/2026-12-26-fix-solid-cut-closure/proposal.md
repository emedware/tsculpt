# Proposal

## Why

Removing the coat-rack hub’s tip with a single box cutter produced 60 open edges in the default CLI export, while the hand-built version had zero. A reliable subtraction lets human authors and coding agents express the flat print surface directly as a cut.

## What Changes

- Correct single-box subtraction for the planar truncation of the closed, socketed hub.
- Cover cut geometry and mesh closure through the native backend and CLI, then replace the manual underside cap in the example with the verified cut.

## Capabilities

### New Capabilities

### Modified Capabilities

- `solid-booleans` gains a closure requirement for the hub-style planar truncation.

## Impact

Affects the ts-csg subtraction path, regression tests, the coat-rack example, and the corresponding backlog entry. The existing public Boolean API suffices. Intersection and disconnected cutters remain separate cases.
