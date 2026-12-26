# Proposal

## Why

The preview currently clones packed buffers, reconstructs object meshes, then allocates new GPU upload arrays. Viewer updates also eagerly rebuild edges and grid labels.

## What Changes

- Transfer typed mesh data directly to the preview.
- Make edge and grid updates conditional; compare benchmark stages and test repeated updates and disposal.

## Capabilities

### New Capabilities

- mesh-preview provides typed mesh preview transport.

### Modified Capabilities

None.

## Impact

Use worker-owned response buffers and explicit transfer lists in workerRef.
