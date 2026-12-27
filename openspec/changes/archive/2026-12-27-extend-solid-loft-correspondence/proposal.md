# Proposal

## Why

The first solid loft requires equal vertex counts and rejects hollow sections. Resampling by hand destroys shared seams.

## What Changes

- After add-solid-loft archives, replace its correspondence rules. Add automatic matching, indexed mode, seam anchors and persistent hole identifiers. Preserve loft(a,b).
- Require a direct mesh path and benchmark it against hand-built geometry for a two-channel duct reducer.

## Capabilities

### New Capabilities



### Modified Capabilities

- `solid-loft` — Match arbitrary sampled sections and preserve voids.

## Impact

Core geometry, computed facade, public exports, examples and geometry benchmarks. Keep tessellated inputs and existing call forms. No new runtime dependency expected.
