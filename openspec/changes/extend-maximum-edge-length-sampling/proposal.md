# Proposal

## Why

The current maxEdgeLength control bounds adaptive extrusion paths, while primitive and curve constructors still sample through their own paths.

## What Changes

- Apply maximum edge length to curved constructor samples.
- Document the sampled-chord scope and verify adaptive extrusion behavior is preserved.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- control-parameters gains requirements for automatic curved sampling edge-length cap.

## Impact

Coordinate with add-tessellation-controls and use its shared segment-count policy.
