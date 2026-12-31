# Share printing parameters across exports

## Why

Each enclosure export repeats material metadata and the examples reconstruct manufacturing selections. A saved print configuration should supply those choices to every dependent part.

## What Changes

Expose reachable printing parameters from manufacturing operations and resolve them within each model evaluation. Evaluation ownership is explicit and host-managed via a root/queue entry point (`withPrintingEvaluation`): within a host-managed evaluation, manufacturing operations observe that evaluation's printing context across awaited work. A host may serialize independent evaluations to provide this guarantee, must release the context on success or failure before admitting the next evaluation, and nested requests for a different context must run in isolation without outer-field inheritance or fail explicitly before invoking their callback or changing the active context. Fallback hosts without a native async-context primitive serialize root evaluations and do not promise ambient isolation for arbitrary unwrapped reads. Calibration record module exports, including function exports that read the printing context, are evaluated inside that host-managed context.

## Capabilities

### Modified Capabilities

- `manufacturing-profiles` gains the consumer behavior specified here.

## Impact

The integration demos consume this change through the public package, viewer and CLI.
