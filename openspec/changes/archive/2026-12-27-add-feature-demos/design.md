# Design

## Context

The viewer recursively discovers sculpt files. The CLI calls exported functions and accepts labeled overrides. Current kernel tests in src/core exercise computed loftSolid, shell and textContour, while the example package needs its own portable inputs.

## Goals / Non-Goals

Teach each operation in one file with safe ranges and meaningful named comparisons. Leave future edge selection, unequal profiles and shared parameter infrastructure to their own changes.

## Decisions

Use a default function per file and named variants accepting ordinary labeled destructured arguments. Compare sharp and softened boxes side by side, expose a hollow box and a cutaway, and loft three equally sampled sections with consistent winding. Measure a simple straight loft separately from the tilted example.

Use the LiberationSansNarrow subset and its OFL notice from src/core/fixtures if glyph coverage permits. Generate a local TypeScript byte module from the fixture with documented provenance so Node and Vite use identical bytes without network access or Node imports in the model. Keep generated data outside the sculpt file.

## Risks / Trade-offs

An uncapped loft intentionally has boundaries. Check the two rings rather than requiring printability. Compare clamped geometry with a feasible reference, not with an oversize nominal request. Resolve computed output before measurements. Test through the packaged CLI and viewer to catch differences from unit test backends.
