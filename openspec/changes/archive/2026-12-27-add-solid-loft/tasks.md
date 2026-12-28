# Tasks

## 1. Core solid loft

- [x] 1.1 Add `LoftSection` and `loftSolid(sections, options?)` in a new core module, mapping each contour through its frame and connecting corresponding vertices of consecutive sections; verify tests for two squares (volume 400, bounds, `printable`) and three tapered/tilted sections (closed and printable).
- [x] 1.2 Triangulate the first cap with `cw` and the last cap with `ccw`, honouring `caps: false`; verify tests assert cap faces exist by default and are absent with `caps: false` (their boundary edges appear once).
- [x] 1.3 Implement input validation: at least two sections, one outer polygon with no holes, matching vertex counts, consistent winding, finite origins and distinct non-parallel axes, and rejection of coincident consecutive rings; verify each rejection has a test asserting the descriptive error and that no geometry is returned.
- [x] 1.4 Validate the built mesh with `analyzeGeometry` (watertight, manifold, positive volume) and throw on failure; verify tests cover a valid loft and a failing case.

## 2. Public API and documentation

- [x] 2.1 Export `loftSolid` and `LoftSection` from the core barrel and as a lifted computed function in `src/core/public.ts`; verify a test calls it with computed contours and resolves the mesh.
- [x] 2.2 Document the operation, correspondence rule and limits in `openspec/missing.md` (replace the multi-section loft backlog entry) and `press/docs/geometry-model.md`; verify the documented example matches a test.

## 3. Integration checks

- [x] 3.1 Run `npm test`, `npm run check:type` and `npm run test:integration`; verify all pass.

## Workflow follow-up

- Archive the change after review and verification pass.
