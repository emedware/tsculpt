# Compose printable geometry through evaluation

## Why

The brick currently materializes individual primitives and Boolean results to pattern and combine them. Authors should be able to return the complete construction from a sculpt export.

## What Changes

Extend the existing Computed facade wherever the brick construction requires intermediate evaluation or mesh casts.

## Capabilities

### Modified Capabilities

- `computed-facade` gains the consumer behavior specified here.

## Impact

The integration demos consume this change through the public package, viewer and CLI.
