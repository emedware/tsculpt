# How tsculpt represents geometry

tsculpt is a **tessellation-first** geometry library for 3D-printing and fabrication workflows. Curves and curved primitives are sampled into straight-line vertices when they are constructed, and every later operation works on those vertices. tsculpt does not keep exact analytic curves or a boundary-representation (B-rep) kernel that is converted to a mesh only at export time.

A useful analogy is the difference between editing a raster image and editing a vector drawing: tsculpt's operations run on the tessellated ("raster") representation from the start, rather than on exact curves that are tessellated once at the end.

## Representation

- A `Contour` is a list of `Shape`s; each `Shape` has one outer `Polygon` ring and zero or more hole rings, and a polygon is a list of `Vector2` vertices ([`src/core/types/contour.ts`](https://github.com/emedware/tsculpt/blob/main/src/core/types/contour.ts)).
- A `Mesh` is a list of indexed triangle faces over `Vector3` vertices ([`src/core/types/mesh.ts`](https://github.com/emedware/tsculpt/blob/main/src/core/types/mesh.ts)).
- No public geometry value exposes or retains an analytic curve, spline, B-rep or exact surface object.

## Where sampling happens

Every curve and curved primitive chooses its vertex count at construction:

- `circle`, `ellipse`, `annulus`, `sector`, `ringSector`, `roundedRectangle`, `capsule`, `slot`, `star`, and `fillet`/`chamfer` arcs: `generation.grain`, the tessellation controls below, or explicit `segments` ([`src/core/shapes.ts`](https://github.com/emedware/tsculpt/blob/main/src/core/shapes.ts), [`src/core/types/contour.ts`](https://github.com/emedware/tsculpt/blob/main/src/core/types/contour.ts)).
- `bezier`, `catmullRom`, `bspline`: `options.segments`, a `generation.grain` based estimate refined by the tessellation controls ([`src/core/curves.ts`](https://github.com/emedware/tsculpt/blob/main/src/core/curves.ts)).
- Curved 3D primitives (`sphere`, `cylinder`, `cone`, `torus`, `frustum`, ...): `generation.grain`, the tessellation controls below, or explicit `segments` ([`src/core/geometries.ts`](https://github.com/emedware/tsculpt/blob/main/src/core/geometries.ts)).
- Extrusion path sampling: `sampling.maxSegmentLength`, positive `generation.maxEdgeLength`, or `generation.grain` ([`src/core/types/extrusion.ts`](https://github.com/emedware/tsculpt/blob/main/src/core/types/extrusion.ts)).
- `textContour(text, options)`: glyph outlines from caller-supplied TTF/OTF font bytes are flattened into straight-line rings at `generation.grain` precision (quadratic/cubic segments are recursively split until their midpoint deviation and chord length are within the grain step, under a total `MAX_CURVE_SEGMENTS` cap, with the flattening tolerance adapted upward when a call would exceed it so every curve keeps its endpoints and topology), classified into CCW outers with CW counter holes, and normalised through the 2D boolean backend; no font outline or analytic curve object is retained ([`src/core/text.ts`](https://github.com/emedware/tsculpt/blob/main/src/core/text.ts)).

`generation.grain` (default `0.5`) is the chordal tolerance control: constructors derive segment counts so that consecutive vertices are roughly this far apart, subject to per-shape minimums (for example eight segments for a circle). `generation.maxEdgeLength` (default `0`, disabled) caps automatically sampled curved chords (see below) as well as adaptive extrusion path sample spacing, and a per-constructor `segments` option overrides the grain estimate for that call. All globals are documented with the parameter definitions in [`src/core/globals.ts`](https://github.com/emedware/tsculpt/blob/main/src/core/globals.ts) and appear in the parameters panel.

Four further generation controls (all default `0`, disabled; non-positive or non-finite values behave as disabled) express precision intent directly, resolved by one shared rule in [`src/core/tessellation.ts`](https://github.com/emedware/tsculpt/blob/main/src/core/tessellation.ts) (and by checked refinement for sampled curves in [`src/core/curves.ts`](https://github.com/emedware/tsculpt/blob/main/src/core/curves.ts)):

- `generation.tolerance` — chordal deviation (sagitta) bound: segment counts are raised so each straight segment stays within this distance of the arc/curve it approximates. For non-circular shapes the largest curvature radius is used (conservative). For sampled curves the count is doubled until span midpoints lie within `tolerance` of their chords (hard ceiling in `src/core/curves.ts`).
- `generation.angleTolerance` — maximum angle (radians) between adjacent facets/segments around a curved direction, e.g. `angleTolerance: Math.PI / 8` gives a circle at least 16 segments, and a twist of `Math.PI / 2` with `angleTolerance: Math.PI / 16` is sampled in at least 8 steps.
- `generation.minEdgeLength` — minimum sampled edge length: segment counts are capped so sampled edges are not shorter than this, except that each constructor's structural minimum always wins (a radius-`0.2` circle with `minEdgeLength: 5` still builds with 8 segments, while a radius-`10` circle with `minEdgeLength: 2` has at most 31 segments).
- `generation.maxEdgeLength` — maximum sampled chord length: segment counts are raised so automatically sampled curved chords (circle/cylinder rims, curve samples, fillet arcs, twist/rotation steps, geodesic sphere edges) are no longer than this. This guarantee covers sampled chords only; flat interior edges of flat faces (for example a cylinder cap's centre-to-rim spokes or a box face diagonal) are not subdivided by it. When no count can satisfy both `maxEdgeLength` and `minEdgeLength`, the maximum cap wins.

Precedence: an explicit per-constructor `segments` overrides every global tessellation control. Otherwise the count is the largest requirement from `grain`, `tolerance`, `angleTolerance` and `maxEdgeLength`, capped by `minEdgeLength` down to the structural minimum (but never below the count `maxEdgeLength` requires). With all four controls at `0`, geometry is unchanged from the legacy grain-only sampling. Changing a control after construction does not re-tessellate existing geometry; reconstruct with the new values.

## What operations consume

- **2D:** contour booleans (`union`, `intersect`, `subtract`), offset, triangulation, transforms, arrays, mirror, smoothing, simplification, fillet and chamfer read and write existing polygon vertices ([`src/core/types/contour.ts`](https://github.com/emedware/tsculpt/blob/main/src/core/types/contour.ts)). Backends such as clipper2 and earcut receive those vertices.
- **3D:** booleans and hull (`ts-csg`), extrusion (`ts-extrude`), transforms, sectioning, smoothing, shelling, normals and repair read and write the mesh's existing vertices and triangle faces ([`src/core/types/mesh.ts`](https://github.com/emedware/tsculpt/blob/main/src/core/types/mesh.ts), [`src/core/geometry-utils.ts`](https://github.com/emedware/tsculpt/blob/main/src/core/geometry-utils.ts)).

No operation re-evaluates the curve or primitive that produced an operand. Additional vertices in a boolean result come from intersection and splitting of the existing faces, not from re-sampling the source curve.

### Plane cuts

`mesh.cutByPlane(normal, origin?)` (also `cutMeshByPlane` for the helper form) keeps the closed portion of the mesh on the side the normal points into: points with signed distance `normal · (p − origin) ≥ 0`, with `origin` defaulting to `(0, 0, 0)`. The normal need not be unit length; a zero or non-finite normal, or a non-finite origin, throws. Use the opposite normal to keep the other side. For example, `box({ radius: 1 }).cutByPlane(v3(0, 0, 1))` keeps the upper half (`z ≥ 0`) capped by a downward-facing face in the plane `z = 0`, while `box({ radius: 1 }).cutByPlane(v3(0, 0, -1))` keeps the lower half capped upward. The computed facade exposes the same `cutByPlane` method and returns equivalent geometry.

### Solid chamfer and fillet

`mesh.chamfer(distance, selection?)` and `mesh.fillet(radius, segmentsOrOptions?)` (also `chamferMesh`/`filletMesh` for the helper forms) bevel or round selected feature edges of a closed, consistently oriented, manifold solid: each selected edge becomes a planar band (chamfer) or a tangent arc strip sampled into `segments` bands (fillet, default derived from `generation.grain`), and junctions between bands are closed with patch surfaces. Default selection includes every feature edge — facets meeting at a turn of at least 30° (within coordinate-precision tolerance), purely by facet angle regardless of the primitive that produced the mesh — and excludes smooth tessellation seams and coplanar diagonals, so a many-segment cylinder has only its rims treated, a coarse 10-segment cylinder (36° turn) and a 12-sided prism (30° turn) qualify fully, and a sphere with no qualifying creases returns an unchanged copy. Concave (reentrant) edges are included and their bands add material into the recess. Vertices inside a facet (such as a prism cap's fan centre) or lying straight along an edge are ignored, and vertices of arbitrary valence (for example a four-edge pyramid apex) are closed by junction patches. Selection options (unioned when combined) are `edges` (explicit endpoint vertex pairs; unknown or non-feature edges throw), `at`/`position` with `tolerance` (edges whose midpoint is near a point), `minAngleDegrees` (minimum facet turn, allowing explicit shallow creases), `connectedTo`/`chainFrom`/`seedEdges` (seed edges expanded to their connected component through feature edges, selecting whole chains and loops), `connected: true` (expand any other criteria to their connected component), `predicate` (a callback over candidate edge info), and `creaseAngleDegrees` (the default-selection threshold, default 30°). `selectSolidEdges(mesh, options?)` lists the edges a call would treat. Unselected edges stay sharp outside junction trims, and rim size is independent of tessellation chord length, so a radius-3 fillet targeting only the upper loop of a 96-sided diameter-50, height-8 cylinder sets back 3 from the upper rim, leaves the lower rim sharp and stays printable:

```ts
cylinder({ radius: 25, height: 8, segments: 96 }).fillet(3, {
	segments: 4,
	at: [25, 0, 4],
	tolerance: 2,
	connected: true,
})
```

A flanged pipe with a recessed boss can use the same calls: round the flange rims and the boss recess transitions by selecting their loops/seeds, with no manual triangle assembly. The size clamps to the available room: on the general path it is the largest size whose trims fit, found by bisection after bracketing (zero-length rail collapse at the bound is allowed; a size that collides at every scale throws naming the offending edge), and on the legacy convex path it is half the shortest facet edge and the available in-plane room. `0` returns an unchanged copy, and negative/non-finite sizes, non-positive-integer `segments`, invalid selection parameters, unknown edges, and open or non-manifold input throw descriptive errors naming the offending edge, returning no partial geometry; results are post-validated and throw instead of returning invalid geometry (post-validation failures are never silently clamped to a near-zero size). For example, `box({ radius: 5 }).chamfer(1)` chamfers a 10×10×10 cube into 24 vertices and 44 triangles, and `box({ radius: 5 }).fillet(1, 4)` rounds it with four arc segments per edge. The computed facade exposes the same methods and options and resolves to the same geometry as the concrete mesh.

### Solid loft

`combine(...meshes)` composes closed shells into one preview mesh by concatenating their topology without a boolean operation; use it for assemblies whose members print independently, while `union` remains the solid-merging operation. Its inputs and result are composable values, so it chains with the other public operations.

`inspect(geometries, observe)` observes the concrete resolved meshes of composed geometry at evaluation time without leaving the composable graph; the callback runs public analysis or reporting and the first geometry is returned unchanged. Use `info(message, details)` inside the callback to attach structured report data to diagnostics while keeping the resolved geometry as the export value.

`loftSolid(sections, options?)` (also `loftSolidBase` for the direct form) builds a closed, outward-oriented solid through an ordered list of placed 2D profiles. Each section is `{ contour, origin, xAxis, yAxis }` and places its contour in 3D by `origin + u·xAxis + v·yAxis`, so a section can be tapered, shifted or tilted independently. Correspondence is automatic by default: equal vertex counts pair by index, while unequal counts are matched by a deterministic nearest seam in section coordinates (index tie-breaks) followed by a linear merge of edge midpoints on the normalized perimeter — one ring advances per triangle, both for a quad — so every source boundary vertex is kept and repeated evaluations choose identical seams. Force the behaviour with `correspondence: 'index'` (strict: unequal counts are rejected) or `correspondence: 'auto'`, and pin explicit paired vertices with seam anchors, e.g. `anchors: [{ a: 0, b: 3 }]` (vertex `a` of the lower section paired with vertex `b` of the upper; anchors split the rings into spans and must keep the same order around both rings). The first section is capped facing against the section order and the last along it (the `extrude()` convention, via perforated-cap triangulation); `caps: false` leaves both ends open. Every section must hold a single outer polygon and consistent winding (consistently clockwise sections are accepted and flipped outward; mixing directions is rejected), frames must be finite with non-zero, non-parallel axes, and consecutive sections must not coincide — violations throw descriptive errors naming the offending section, hole or anchor and produce no geometry. Missing or changed hole ids, crossed anchors and intersecting strips are rejected the same way. The built mesh must analyze as `printable` when capped; with `caps: false` it must still be manifold, consistently oriented and non-degenerate, with side faces pointing outward relative to the section order. For example, lofting two 10×10 squares 4 apart — origins `(0, 0, 0)` and `(0, 0, 4)` with identity `xAxis`/`yAxis` — gives a printable box of volume 400 spanning `z ∈ [0, 4]`.

Through holes persist by stable id: pass `holes: [{ id, polygon }]` on each section (loops in section coordinates), or carry the holes in the contour shape with `holeIds` parallel to the shape holes. Every section must carry the same set of hole ids; inner walls are reversed relative to the outer wall and the caps are triangulated around the holes, so the passages stay open. Holes are matched by id, never by list position.

```ts
const mesh = loftSolid([
  { contour: rect({ size: 10 }), origin: v3(0, 0, 0), xAxis: v3(1, 0, 0), yAxis: v3(0, 1, 0) },
  { contour: rect({ size: 10 }), origin: v3(0, 0, 4), xAxis: v3(1, 0, 0), yAxis: v3(0, 1, 0) },
])
```

Two-channel duct reducer — a wide square pad tapering to a smaller, shifted octagonal neck while two bores run through (the second section lists its bores in swapped order, matched by id):

```ts
const bore = (cx, size) => [v2(cx - size / 2, -size / 2), v2(cx + size / 2, -size / 2), v2(cx + size / 2, size / 2), v2(cx - size / 2, size / 2)]
const ductSection = (contour, z, flip) => ({
  contour,
  origin: v3(0, 0, z),
  xAxis: v3(1, 0, 0),
  yAxis: v3(0, 1, 0),
  holes: flip
    ? [{ id: 'bore-b', polygon: bore(3, 3) }, { id: 'bore-a', polygon: bore(-3, 2) }]
    : [{ id: 'bore-a', polygon: bore(-4, 2) }, { id: 'bore-b', polygon: bore(4, 3) }],
})
const duct = loftSolid([
  ductSection(rect({ size: 20 }), 0, false),
  ductSection(rect({ size: 16 }), 3, true),
  ductSection(regularPolygon({ sides: 8, radius: 7 }), 6, true),
])
```

This is a computed value (resolve it with `.compute()` or use it in a sculpt expression); `loftSolidBase` is the direct, awaited form of the same call.

### Planar face with holes

`planarFace({ outer, holes, normal? })` (also `planarFaceBase` for the direct form) builds an oriented open mesh patch from coplanar 3D loops — for example a perforated electronics panel fitted to neighbouring surfaces, without hand-assembling triangles. `outer` and each entry of `holes` (default none) are arrays of 3D points (`Vector3`, `[x, y, z]`, or `{x, y, z}`). The plane is derived from the outer loop's area vector; without `normal` the outer winding sets the orientation, and an optional `normal` must be parallel to that plane and then orients the faces. Hole winding may be either direction and is normalized internally. Loops are projected through a local frame, validated (simple, coplanar, holes strictly inside the outer loop, holes disjoint and non-touching, scale-aware tolerances), and triangulated via the 2D contour triangulation; every input boundary segment — including subdivided collinear splits along a straight edge — occurs exactly once in the result, and the returned vertices are the input points in input order (outer first, then holes), so neighbouring walls can reuse those indices/vertices to stitch a closed solid with no welding or Boolean. Degenerate, self-intersecting, non-coplanar, touching or nested loops, and a non-parallel normal, reject with an error naming the offending loop/vertex and produce no geometry; inputs are never mutated. The computed facade accepts a computed options object, outer loop, hole loops, or normal with the same semantics.

```ts
// Perforated electronics panel on a tilted plane (socket cutouts stay open).
// Plane z = (9x + 8y)/60 = 0.15x + (2/15)y, so every point is exactly coplanar.
const onPanel = (x: number, y: number) => v3(x, y, (9 * x + 8 * y) / 60)
const panel = planarFace({
  outer: [onPanel(0, 0), onPanel(40, 0), onPanel(40, 30), onPanel(0, 30)], // tilted quad
  holes: [
    [onPanel(8, 8), onPanel(16, 8), onPanel(16, 14), onPanel(8, 14)], // socket cutout
    [onPanel(24, 18), onPanel(32, 18), onPanel(32, 24), onPanel(24, 24)], // second cutout
  ],
})
// `panel` is computed geometry; resolve it (as in sculpt expressions, where
// it can be used directly) to the open patch: area = outer area - cutouts,
// all boundary segments occur once. Thicken the resolved patch for a plate:
const solid = (await panel.compute()).thicken(2)
```

### Mesh projection and thickening

`mesh.project(normal, origin?)` (also `projectMesh`) orthographically projects the mesh onto the plane through `origin` (default `(0, 0, 0)`) with the given `normal`, returning the union of the projected triangles as a 2D contour in the same deterministic plane frame as `section` (`u` is the axis least parallel to the normalized normal projected into the plane, `v = n × u`, points map to `((p − origin)·u, (p − origin)·v)`). Overlapping projections are unioned with no duplicate regions and holes in the footprint appear as contour holes; triangles that collapse in projection are skipped. A zero/non-finite normal or a non-finite origin throws. Because contour union uses the active 2D backend, `project` returns the same `MaybePromise` form as contour booleans (await it, or use it through the computed facade). For example, `box({ radius: 1 }).project(v3(0, 0, 1))` is the 2×2 square footprint of area 4; projecting along `v3(1, 1, 0)` gives the oblique footprint of area 4√2.

`mesh.thicken(thickness)` (also `thickenMesh`) turns a planar, orientable, manifold open patch into a closed solid: each side is offset by half the thickness along the patch normal (the positive side keeps the input winding, the negative side is reversed) and every boundary loop — outer loops and hole rims alike — is stitched with a rim wall, so the two sides are exactly `thickness` apart. Non-positive/non-finite thickness, thickness below the floating-point resolution at the patch's coordinate magnitude (the offset sides would round together), empty meshes, any closed or opposite-wound connected component, curved/bent (non-planar) patches, non-manifold edges or vertices, and inconsistently oriented faces throw descriptive errors; the source mesh is never mutated. For example, thickening a flat 4×4 square patch by 2 gives a printable 4×4×2 slab of volume 32, and a 4×4 frame patch with a 2×2 hole thickened by 2 gives a printable frame (volume 24) whose hole runs through the solid.

### Shell / hollow

`mesh.shell(thickness)` (also `shellMesh` for the helper form) hollows a closed solid to a uniform wall: the outer surface is kept unchanged and an inward-offset cavity shell with reversed orientation is appended (no shared vertices), so the result is one closed, consistently oriented two-shell mesh whose signed volume is outer minus cavity. Each inner face is parallel to its outer face at perpendicular distance `thickness`, and inner corners lie at the intersection of the offset face planes, so planar solids keep exact thickness at edges and corners. On curved walls the offset is facet-wise — thickness holds per triangle face and the error shrinks with the sampling density chosen at construction (`generation.grain`, `segments`). The input must be closed, manifold and consistently oriented with positive volume; non-positive/non-finite thickness, open/non-manifold input, and thickness that collapses or inverts the cavity throw descriptive errors, and the source mesh is never mutated. There are no openings or drain holes in `shell` itself — cut them afterwards with ordinary subtractions. For example, `box({ radius: v3(10, 5, 3) }).shell(1)` yields a printable hollow box of volume 624 with an 18×8×4 cavity.

### Dimensioned holes

`mesh.hole(spec)` and `mesh.holes(specs)` (also `holeMesh`/`holesMesh` for the helper forms) cut dimensioned holes along the inward local Z of an entry frame, instead of building Boolean cutter solids by hand. The frame may be a `frame({ origin, z, xHint })`, a plain `{ origin, z, xHint }` options object, or spelled inline as `origin` + `z` on the spec. Depths are measured axially from the entry point along frame Z. The main bore is sized by `diameter`, optionally tapering to `endDiameter` at its end; give either a blind `depth` or `through: true` (through cuts run to the last solid exit along the axis). A `counterbore: { diameter, depth }` adds a flat-bottomed recess from the entry, and a `countersink: { diameter, angle }` adds a conical recess whose `angle` is the included angle (degrees when greater than π, so `{ angle: 90 }` is a 90° countersink; radians otherwise). For example, a multi-hole mounting plate:

```ts
box({ radius: v3(40, 30, 3) }).holes([
	{ origin: v3(-28, -14, 3), z: v3(0, 0, -1), diameter: 12, endDiameter: 11, depth: 4 },
	{ origin: v3(-28, 14, 3), z: v3(0, 0, -1), diameter: 8, through: true, counterbore: { diameter: 14, depth: 2 } },
	{ origin: v3(0, 14, 3), z: v3(0, 0, -1), diameter: 8, through: true, countersink: { diameter: 14, angle: 90 } },
	{ origin: v3(28, 0, 3), z: v3(0, 0, -1), diameter: 8, through: true },
])
```

Clear, isolated cuts on planar faces need no Boolean: disjoint openings on a shared face are retriangulated once, the sampled walls are bridged to the entry (and exit) rims, and blind ends are capped flat — so a small parameter edit rebuilds only the touched faces. Interacting cuts and curved entries fall back to Boolean subtraction of an equivalent cutter with the same semantics. Computed spec fields (a computed frame, diameter, depth, …) resolve with the same semantics as concrete ones. Non-positive dimensions, recesses no wider than the bore, recesses at least as deep as a blind hole, blind breakouts and missed targets throw an error naming the offending `hole[index]`, and no partial geometry is produced; the source mesh is never mutated. The runnable demo is `example/features/holes.sculpt.ts`.

### Mesh subdivision and decimation

`mesh.subdivide(iterations?)` (also `subdivideMesh`) applies Loop subdivision: each iteration quadruples the triangle count (`faces × 4^iterations`; sizing is exact), interior vertices use the Warren β rule and interior edge points the 3/8–1/8 rule, while boundary vertices/edges use the 3/4–1/8 and midpoint rules so boundary loops are preserved topologically (each boundary edge is split in two per iteration). `mesh.decimate(targetTriangles)` (also `decimateMesh`) greedily collapses the shortest edge (ties by endpoint indices) whose collapse passes the link condition and stays manifold with no duplicated faces, moving the survivor to the edge midpoint; it reduces the count by two per interior collapse. Boundary-incident edges are never collapsed, so open meshes keep their boundary loops — vertex positions and edge count — exactly, and closed meshes stay closed. Stopping: subdivision stops after the requested iteration count (`0` returns an unchanged copy; negative/non-integer counts throw); decimation stops at or below the target, or earlier when no topology-preserving collapse remains. `decimateMeshDetailed(mesh, target)` returns `{ mesh, sourceTriangles, targetTriangles, achievedTriangles, reachedTarget, stoppedReason: 'target' | 'topology', collapses }` so the achieved count is always visible; `decimateMesh`/`mesh.decimate` return just the mesh. Non-manifold, inconsistently oriented, or malformed input (edge shared by >2 faces, duplicated face vertex sets including reversed-winding "pillow" duplicates, disconnected vertex fans, boundary vertex incident to ≠0/2 boundary edges, invalid indices, non-finite coordinates) throws naming the condition; inputs are never mutated. For example, `box({}).subdivide(1)` turns a 12-triangle cube into 48 closed triangles, and `.decimate(24)` then reduces it toward 24 triangles while reporting `achievedTriangles` if topology stops it first.

### Local coordinate frames

`frame({ origin, z, xHint })` (also `frameBase` for the direct form) builds an orthonormal local frame: `z` is normalized, `xHint` is projected onto the plane perpendicular to `z` and normalized as the X axis, and `Y = Z × X`. `origin` defaults to `(0, 0, 0)` and `z` to `(0, 0, 1)`. Without `xHint`, X is derived from the world basis axis least aligned with `z` (XYZ tie order). A zero/non-finite `origin`, `z` or `xHint`, or a hint parallel to `z`, throws an error naming the offending input and produces no geometry.

- `frame.point(p)` maps a local point (`origin + R·p`); `frame.direction(d)` maps a local direction (`R·d`, no translation).
- `frame.inverse()` is the inverse frame; `parent.compose(child)` applies `child` first, then `parent`.
- `frame.mirror()` / `frame.mirror('x'|'y'|'z')` negates that local axis; `frame.mirror(normal, origin?)` reflects the frame across the given plane. Mirroring twice with the same arguments restores the original frame. Handedness (the determinant sign) is stored through composition, inversion and mirroring.
- `frame.place(mesh)` transforms each unique mesh vertex once and, for a negative determinant, swaps each face's winding once — so mirrored placements of closed solids keep positive signed volume without hand-reversing triangles. The source mesh is never mutated.

The computed facade accepts computed `origin`/`z`/`xHint` fields (or a computed options object) and exposes the same methods; changing a parameter resolves with exactly the eager semantics above.

```ts
// Repeated angled brackets: one bracket built upright, placed by frames.
const bracket = box({ radius: v3(6, 1, 1), center: v3(0, 0, 6) })
const brackets = [0, 1, 2].map((i) =>
  frame({
    origin: v3(i * 20, 0, 0),
    z: v3(Math.sin(i * 0.6), 0, Math.cos(i * 0.6)), // tilt increasing with i
    xHint: v3(0, 1, 0),
  }).place(bracket)
)
const mirroredBracket = frame({ origin: v3(60, 0, 0) }).mirror('x').place(bracket)
```

## Consequences and trade-offs

- **Precision is fixed before operations.** Set `generation.grain`, per-constructor `segments` and `generation.maxEdgeLength` for the smallest feature before chaining booleans or extrusions. Changing them after a contour or mesh exists does not change that value; reconstruct or recompile the model at the new density.
- **Approximation is inherited and irreversible.** A boolean or extrusion result cannot be re-tessellated to a smoother curve without rebuilding its operands and the operation from source. Approximation error is not tracked per feature and may accumulate through chained operations.
- **Curved bounds may undershoot nominal dimensions.** A sampled circle's polygon may be slightly smaller than its nominal diameter because finite straight segments replace the ideal arc. The [validation skill](https://github.com/emedware/tsculpt/blob/main/skills/tsculpt-validation/SKILL.md) describes the tolerance to allow when checking dimensions.
- **Exports are mesh-native.** Supported formats (STL, OBJ, AMF, X3D, DXF) serialize the tessellated geometry; there is no exact-curve or B-rep exchange format such as STEP or IGES, and no NURBS support.
- **The mesh-native choice fits 3D printing.** The default export is STL and validation focuses on watertightness, manifoldness, orientation and printability; a triangle mesh is the native input for slicers.

## Why this helps caching

Because every intermediate result is concrete vertex or mesh data, a computation node can cache its resolved result and an unchanged branch can be reused without repeating its sampling or operations. The computed runtime memoizes each node's resolved result and invalidates dependents when inputs change (see [`builders.md`](builders.md)).

Current scope: per-node memoization within a render is implemented; changing `generation` globals (such as `grain`) invalidates the dependency chain of a reused module-level export before the next render (`computed-runtime`).
