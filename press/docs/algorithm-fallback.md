---
title: algorithm-fallback
---

# algorithm-fallback

Provide predictable fallback from the preferred CSG WASM backend to JSCAD when
WASM loading or initialization fails, across the supported 3D operations.

## How it works

### Reliable algorithm fallback
For `union3`, `intersect3`, `subtract3`, and `hull3`, the system uses the preferred CSG WASM backend and falls back to JSCAD only if WASM loading or initialization fails.

When a user calls any of `union3`, `intersect3`, `subtract3`, or `hull3` and the preferred CSG WASM module cannot initialize, the operation executes using JSCAD and a diagnostic identifies the fallback.

When CSG WASM initialization has failed and a user calls any of `union3`, `intersect3`, `subtract3`, or `hull3` again, the call dispatches directly to JSCAD without retrying WASM initialization.

When multiple calls to `union3`, `intersect3`, `subtract3`, or `hull3` are made after CSG WASM initialization failure, only a single diagnostic identifying the JSCAD fallback is issued for the process.

When CSG WASM initialization succeeds and a user calls any of `union3`, `intersect3`, `subtract3`, or `hull3` again, the WASM backend is reused without reinitializing it and JSCAD is not invoked.

When CSG WASM initializes successfully but geometry computation for any of `union3`, `intersect3`, `subtract3`, or `hull3` throws an error, the error propagates to the caller, JSCAD is not invoked, and no fallback diagnostic is issued.

## See also

- [Getting started](./quickstart.md)
