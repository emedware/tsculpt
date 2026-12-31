---
title: cli-geometry-compilation
---

# cli-geometry-compilation

Provide predictable CLI geometry compilation behavior across the supported
geometry workflows and their consumers, including the packaged (installed)
CLI entry point.

## How it works

### Reliable cli geometry compilation

The system satisfies the following observable behavior for supported inputs.

When users compile a sculpt containing subtraction — a centered box with radius 10 minus a centered through-cylinder with radius 3 and height 30 — through the packaged CLI (`npm pack` → install → `tsculpt compile`), the process exits 0 with no `No registration done/pending` DI error; the output is a valid nonempty binary STL (`84 + 50 × triangles` bytes); its bounding box is 20×20×20 within 1e-3; its volume is within 2% of the analytic box-minus-cylinder volume.

When users compile a primitive-only sculpt (no boolean) through the packaged CLI, the process succeeds and exports the primitive's STL (registration must not break the no-DI path).

When the packaged CLI exports the subtraction fixture using ts-csg, the STL has no degenerate triangles; every undirected edge has exactly two incident faces with opposite traversal after matching coincident STL vertices; topology is asserted as its own check, separately from the CLI registration assertions.

### Packaged planar mesh repair

The packaged CLI compiles a sculpt that repairs a supported planar hole and returns the repaired geometry.

When an installed CLI runs a sculpt that repairs a simple concave planar hole, compilation succeeds and the exported cap is nonoverlapping and consistently wound.

## Model diagnostic gating

Compilation collects model diagnostics through module initialization and
evaluation. Geometry-producing commands accept `--verbose <info|warn|error>`
(default `warn`) and print findings at or above that threshold to stderr as
`severity: message (source/code)`. Invalid levels fail before compilation.
Warning and info findings leave compilation successful and still write the
geometry; any error finding rejects compilation after printing all findings and
leaves output files absent or untouched. JSDoc model notes are static
documentation and are never printed to stderr at any verbosity. See
[Model diagnostics](./model-diagnostics.md).

## See also

- [Model diagnostics](./model-diagnostics.md)
- [Getting started](./quickstart.md)
