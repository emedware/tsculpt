# algorithm-fallback Specification

## Purpose

Provide predictable fallback from the preferred CSG WASM backend to JSCAD when
WASM loading or initialization fails, across the supported 3D operations.

## Requirements

### Requirement: Reliable algorithm fallback
For `union3`, `intersect3`, `subtract3`, and `hull3`, the system SHALL use the preferred CSG WASM backend and fall back to JSCAD only if WASM loading or initialization fails.

#### Scenario: WASM initialization failure falls back to JSCAD
- **WHEN** a user calls any of `union3`, `intersect3`, `subtract3`, or `hull3` and the preferred CSG WASM module cannot initialize
- **THEN** the operation executes using JSCAD and a diagnostic identifies the fallback

#### Scenario: Subsequent calls reuse the selected fallback backend
- **WHEN** CSG WASM initialization has failed and a user calls any of `union3`, `intersect3`, `subtract3`, or `hull3` again
- **THEN** the call dispatches directly to JSCAD without retrying WASM initialization

#### Scenario: Fallback diagnostic is issued only once
- **WHEN** multiple calls to `union3`, `intersect3`, `subtract3`, or `hull3` are made after CSG WASM initialization failure
- **THEN** only a single diagnostic identifying the JSCAD fallback is issued for the process

#### Scenario: Successful initialization is reused
- **WHEN** CSG WASM initialization succeeds and a user calls any of `union3`, `intersect3`, `subtract3`, or `hull3` again
- **THEN** the WASM backend is reused without reinitializing it and JSCAD is not invoked

#### Scenario: Computation errors after successful initialization propagate
- **WHEN** CSG WASM initializes successfully but geometry computation for any of `union3`, `intersect3`, `subtract3`, or `hull3` throws an error
- **THEN** the error propagates to the caller, JSCAD is not invoked, and no fallback diagnostic is issued
