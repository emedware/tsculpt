# Design

## Context

`AMesh.transform(matrix)` wraps the mesh in a lazy `MatrixedMesh` whose `toMesh()` maps vertices but keeps face indices unchanged (`src/core/types/mesh.ts`). A reflection has determinant −1, so transforming a mesh with a reflection matrix inverts winding; `analyze()` would then report negative signed volume or inconsistent orientation. `AContour.transform(matrix)` similarly maps vertices and keeps polygon order, and `Shape` expects an outer polygon CCW and holes CW. New public methods are only reachable through the computed facades when registered with `markComputedMethod` (`src/core/computed/factories.ts` reads that metadata). `src/core/math.ts` already provides `reflect(v, normal)` for single vectors.

## Goals / Non-Goals

**Goals:**
- Reflection for meshes across an arbitrary plane and for contours across an arbitrary line.
- Valid winding after reflection for both base and computed geometry.
- Clear errors for degenerate planes/axes.

**Non-Goals:**
- No new boolean/DI backend; mirroring is a pure transform.
- No UI control; callers use the API or expression helpers.
- No change to `transform()` itself (it stays winding-preserving for arbitrary matrices).

## Decisions

- **Reflection formula**: reflect point `p` across the plane through `o` with unit normal `n` as `p' = p − 2·((p − o)·n)·n`. Implement with a `Matrix4`/`Matrix3` built from `I − 2 n nᵀ` plus the origin translation, reusing `transform()` for vertex mapping. This keeps one matrix code path and supports composition with existing transforms.
- **Winding restoration**: after reflecting, reverse every face `[a, b, c]` to `[a, c, b]` (meshes) and reverse each polygon's vertex order (contours). This is done in the mirror method, not in `transform()`, so ordinary affine transforms keep current behavior. For contours, copy the vertex array before reversing — `APolygon.reversed` mutates `this.array` in place, so the implementation must not reuse it on source polygons.
- **Convenience methods**: `mirrorX/Y/Z` delegate to `mirror` with unit normals, mirroring `rotateX/Y/Z`.
- **Validation**: normalize the normal/axis; throw when its length is zero or any component is non-finite. This matches the descriptive validation style used by shape constructors (e.g. `annulus`).
- **Result type**: build a concrete `Mesh`/`Contour` from reflected vertices and re-wound faces/polygons instead of returning a `MatrixedMesh`, keeping the result stable for downstream code that inspects faces.

## Risks / Trade-offs

- Winding reversal assumes the input mesh was consistently wound; mirroring an inconsistently wound mesh reverses its inconsistency too (as any isometry does). Mitigation: document that mirror preserves input consistency rather than repairing it.
- `APolygon.reversed` mutating the source array is a trap for implementers. Mitigation: copy arrays in `mirror`; add a regression test asserting the source contour is unchanged after mirroring.
- Reflection of open meshes is well-defined but not "printable"; tests use closed solids for orientation assertions.

## Migration Plan

None; additive API.
