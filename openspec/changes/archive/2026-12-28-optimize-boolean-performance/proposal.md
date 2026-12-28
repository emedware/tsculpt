# Proposal

## Why

The 48-segment 4×2 brick in `example/lego.sculpt.ts` feeds 1,548 triangles into one nine-operand union. The current BSP reduction produces 160,652 triangles before cleanup. Each pairwise call transfers the growing mesh through JavaScript. TypeScript then rebuilds topology repeatedly to repair and simplify it. The unfinished repair experiment reduces a box with one stud to 662 triangles at 1 mm overlap but leaves 2,182 at the example's 0.5 mm overlap. Around 204 triangles suffice for either shape.

## What Changes

- Make `crates/ts-csg` responsible for the complete WASM solid boolean pipeline. Move multi-operand reduction, cleanup, coplanar simplification and validation into Rust. Keep intermediate meshes in Rust for the duration of each operation.
- Consolidate the existing Rust mesh repair and TypeScript cleanup algorithms around shared indexed topology. Simplify shared boundaries consistently across adjacent patches, preserve holes and sharp edges, and reject unsafe candidates.
- Limit fragmentation during reduction. Measure disjoint grouping, balanced evaluation and intermediate simplification against sequential BSP. Preserve operation semantics and the printability contract from `fix-boolean-mesh-quality`.
- Keep the TypeScript API, computation graph, caching, backend selection, diagnostics and no-WASM fallback. Remove duplicate cleanup on the Rust path after parity tests pass.
- Benchmark the exact brick and separate diagnostic cases. Require at most 5,000 final triangles, target about 3,000, and verify the 2 s CLI and 5 s preview-plus-analysis budgets on a documented reference machine. Report measured changes without assuming a Rust speedup.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- [solid-booleans](specs/solid-booleans/spec.md) covers Rust execution, bounded fragmentation, geometry preservation, fallback and deterministic printable output.
- [geometry-benchmarks](specs/geometry-benchmarks/spec.md) covers reproducible fixtures, per-stage measurements and end-to-end budgets.

## Impact

Changes the internal WASM interface, Rust BSP integration, `src/algorithms/{ts-csg,boolean-cleanup,merge-coplanar}.ts`, real-backend tests, benchmark runner and Press documentation. Rebuild WASM with the corresponding adapter. Existing public operations and authoring syntax stay compatible. See the [design](design.md) for migration boundaries and [tasks](tasks.md) for verification.
