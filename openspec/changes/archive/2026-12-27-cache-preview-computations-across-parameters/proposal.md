# Proposal

## Why

Constant exports invalidate entire computation graphs when generation parameters change, while function exports may create fresh nodes each time.

## What Changes

- Reuse unchanged geometry across parameter edits.
- Verify cached and uncached output equivalence and benchmark the slider sequence.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- computed-runtime gains requirements for selective reuse across preview evaluations.

## Impact

Extend computed runtime and worker with worker-local bounded LRU for eligible pure nodes.
