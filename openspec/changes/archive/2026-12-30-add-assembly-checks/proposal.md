# Proposal

## Why

A final seated view misses collisions during insertion.

## What Changes

- The public API will measure minimum gap and locate interference along insertion, sliding or rotation paths. Check tolerance extremes, distinguish intentional interference from collisions and report sampling resolution.
- When the sampling budget runs out near contact, the operation will mark that interval unresolved rather than declaring the path clear.

## Capabilities

### New Capabilities

- `assembly-checks` — Assembly checks.

### Modified Capabilities

None.

## Impact

Affects the optional manufacturing library and viewer diagnostics. Builds on add-mating-fits. See [modeling and workflow backlog](../../../../openspec/missing.md) for examples.
