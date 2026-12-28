# Tasks

## 1. Capped clipping

- [x] 1.1 Implement indexed triangle clipping and cap triangulation. Test oblique cuts, holes, disconnected loops, coplanar faces, misses, invalid inputs and opposite seam incidences.
- [x] 1.2 Expose cutByPlane on base and computed meshes. Document normal direction and verify both APIs produce equivalent geometry on the documented example.

## 2. Boolean acceleration

- [x] 2.1 Add conservative box recognition and bypass for reference runs. Verify partial coverage, ambiguous contacts, impostor boxes and multi-cutter ordering against general CSG.
- [x] 2.2 Compare explicit clipping, accelerated subtraction and forced general ts-csg on the pointed hub in Chromium and Node. Publish timings and topology checks in press/docs/benchmarks.md and enable automatic dispatch only with measured speedup and equivalent solids.
