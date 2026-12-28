# Proposal

## Why

Successive pairwise BSP booleans re-split accumulated meshes: a box unioned with eight 48-segment stud cylinders grows from about 1.5k operand triangles to 160,652 faces, and the hollow brick reaches roughly 250k faces and takes ~10 s to preview or compile. Simple multi-feature models should stay fast and compact.

## What Changes

- Reduce boolean fragmentation in `booleanReduce` by avoiding re-splitting unaffected faces across successive operands and evaluating grouped or balanced reduction order.
- Merge redundant coplanar fragments and retriangulate cleanly without changing geometry, topology guarantees or winding.
- Add a repeatable boolean-heavy benchmark fixture (stud union, cavity subtraction and ring unions from the 4×2 brick) reporting face counts and timings, with regression bounds on the result face count.
- Keep the printability guarantees from `fix-boolean-mesh-quality` as acceptance criteria and record the measured improvement in the benchmark report.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `solid-booleans`: Boolean results must avoid unnecessary fragmentation while preserving geometry and closed, orientable topology.
- `geometry-benchmarks`: The benchmark command must report a boolean-heavy multi-feature workload with face counts and timings.

## Impact

Affects `src/algorithms/ts-csg.ts`, boolean reduction and coplanar merging helpers, the benchmark command/report, and Press benchmark/boolean pages. Depends on `fix-boolean-mesh-quality` so optimization is measured against the printable-output contract.
