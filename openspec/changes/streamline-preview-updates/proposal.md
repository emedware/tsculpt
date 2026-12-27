# Proposal

## Why

Chromium showed the cog for 836 ms on one hub edit and 1,664 ms on two quick edits. Startup submitted two renders.

## What Changes

- Render once with resolved defaults and coalesce pending edits.
- Deliver geometry before statistics and delay the cog by 100 ms.
- Measure actual edit-to-frame latency in Chromium.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `mesh-preview` — Latest preview, progress and statistics ordering.

## Impact

EntryViewer, worker transport, pack analysis and browser tests.
