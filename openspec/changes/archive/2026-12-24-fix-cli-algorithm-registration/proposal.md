# Proposal

## Why

CLI boolean compilation fails with No registration done/pending.

The registration and sculpt import-rewrite fix already landed in `8f8d3e5`
under the archived `unify-algorithm-registration` (`compileMesh` registers
the runtime backends through the shared order before evaluating a sculpt,
and `rewriteTsculptImports` points bare `tsculpt` imports at the CLI bundle
so the sculpt shares one DI instance). The remaining gap is
packaged-install regression coverage: proving the installed CLI
(`npm pack` → install → `tsculpt` bin) compiles a subtraction sculpt
without loading a second, unregistered DI instance.

## What Changes

- Initialize the packaged CLI geometry services once before evaluating sculpt exports, using a shared initializer after unify-algorithm-registration. Keep primitive compilation working and avoid duplicate-registration failures.
- Add focused regression coverage for the packaged CLI and document observable behavior. Success is measured on the CLI-visible contract: the packaged `tsculpt compile` of a subtraction sculpt exits 0, writes a valid nonempty binary STL whose bounding box and volume match the analytic result within tolerance, and produces no `No registration done/pending` DI error. This change does **not** guarantee ts-csg backend output watertightness (see the backend follow-up under Impact).

## Capabilities

### New Capabilities

- `cli-geometry-compilation` covers the behavior described by this change.

### Modified Capabilities

None.

## Impact

Affected areas include src/cli/compiler.ts and src/core/ts/di.ts. Dependencies and coordination include unify-algorithm-registration (landed) and fix-csg-intersection for the ts-csg backend follow-up (cap-seam boundary edges and degenerate rim triangles in boolean output). Keep the `crates/ts-csg` repair and unrelated model/geometry changes outside this change's scope.
