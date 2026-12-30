# Proposal

## Why

Separate male and female recipes drift when dimensions change.

## What Changes

- The public API will generate matched pins, keyed sockets, dovetails, tongue-and-groove joints and snap fits with lead-ins, stops, root relief and accessible assembly paths.
- When a socket blocks insertion, the operation will locate the obstruction and flag the joint as inaccessible.

## Capabilities

### New Capabilities

- `print-joints` — Assembly joints.

### Modified Capabilities

None.

## Impact

Affects the optional manufacturing library and viewer diagnostics. Builds on add-assembly-checks. See [modeling and workflow backlog](../../../../openspec/missing.md) for examples.
