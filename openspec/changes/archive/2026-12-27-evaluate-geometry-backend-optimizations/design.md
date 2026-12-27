# Design

## Context

The JavaScript extrusion fallback and unintegrated math WASM remain, and VectorMap uses quantized string keys. The benefits of changing these paths are unmeasured.

## Goals / Non-Goals

**Goals**

- Measure backend and mesh-storage changes before adopting them.

**Non-Goals**

- Changes to unrelated sculpt operations or file formats.

## Decisions

Use benchmark baselines to compare whole-loop WASM transforms, normals and smoothing including marshaling, and prototype collision-safe numeric VectorMap keys with range checks and equivalent quantization. Compare fallback availability and performance before deciding whether to retain it, and retain visible backend diagnostics. Assess unreferenced shared-memory and merge-coplanar helpers before retiring them. Defer SAB, pooling and LOD without measured need. Existing lazy Clipper2 is already covered.

## Risks / Trade-offs

Microbenchmarks can hide copying and initialization costs. Include end-to-end workloads and report cold and warm runs.
