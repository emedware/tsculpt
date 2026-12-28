# Proposal

## Why

Repeating a feature — a row of holes, a grid of ribs, a ring of teeth — currently requires manual loops and unions. `openspec/missing.md` lists Array/Pattern as high priority. Quick-win order 3 of 10.

## What Changes

- Add mesh pattern methods: `AMesh.linearArray(count, step)`, `gridArray(counts, spacing)` and `circularArray(count, options)`.
- Add the same pattern methods to `AContour`.
- Combine copies with boolean union by default; mesh patterns also support a merge mode that concatenates copies without boolean operations.
- Validate counts and spacing; `count = 1` returns the source geometry without a boolean; `count < 1` or non-finite values throw.
- Expose the methods on the computed mesh and contour facades.

## Capabilities

### New Capabilities

- `geometry-patterns`: linear, grid and circular duplication of meshes and contours.

### Modified Capabilities

None.

## Impact

Affected code: `src/core/types/mesh.ts`, `src/core/types/contour.ts`, their tests and docs. Reuses existing `union3`/`union2` backends and transform methods; no new dependencies.
