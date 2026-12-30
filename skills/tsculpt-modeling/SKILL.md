---
name: tsculpt-modeling
description: "Create or revise a complete tsculpt TypeScript model from a description, sketch or measurements. Use for .sculpt.ts projects and multi-feature parts combining primitives, profiles/lofts, CSG, frames, mesh processing and export."
---

# Build a model from a dimensional brief

Use the local [tsculpt API reference](api-reference.md) to look up public exports, signatures, option types, and methods for this release. The other skills explain modeling workflows and conventions.

Read nearby sculpt files, package scripts and `tsculpt.config.json`. Use the project's installed version and sculpt directory. Run `npx tsculpt init` to set up a project that does not already use tsculpt. Import from 'tsculpt' directly. The CLI transpiles a single scene file, so keep helpers there unless the project already handles external modules.

For common solids, use `box({ radius: v3(width / 2, depth / 2, height / 2), center: v3(x, y, z) })` or `cylinder({ radius, height, center: v3(x, y, z), segments })`. Both are centered on `center` (the origin by default). In both calls, `height` denotes the full Z extent. Read the local [primitive API reference](../tsculpt-primitives/SKILL.md#primitive-api) for other shapes and transforms.

1. Record units, reference origin, outer dimensions, symmetry and mating faces. Follow project units or state an assumption such as millimeters. Separate fixed dimensions from derived ones.
2. Start with a function returning one solid. Use named functions for separately manufactured parts. Keep the default export useful for preview. Build in local coordinates and place each finished feature once.
3. Pick the entry point by workflow: for placement read [primitives](../tsculpt-primitives/SKILL.md) (including `mirror`, `linearArray`/`gridArray`/`circularArray`, local `frame(...)` placement, and tessellation controls), for cuts and joins read [CSG](../tsculpt-csg/SKILL.md), and for shaped sections read [profiles](../tsculpt-profiles/SKILL.md) (curves, `nurbsCurve`/`nurbsSurface`, contour cleanup, `textContour`, `planarFace`, `surfacePatch` for ruled/four-boundary patches with optional tangent continuity, contour `loft()` vs solid `loftSolid()`, and `guidedSweep()` for guided/twisted sweeps along a path). Use [manufacturing](../tsculpt-manufacturing/SKILL.md) for fits plus `shell()`, solid `fillet()`/`chamfer()` edge selection, `draftWalls()` planar wall draft and `deformSolid()` bend/twist/map deformation, and [parametric](../tsculpt-parametric/SKILL.md) for editable controls.
4. Compile early, then add detail. Follow [validation](../tsculpt-validation/SKILL.md) to check dimensions with `analyze()` and inspect the preview; use its mesh operations deliberately — `section`/`project`/`faceNormals`/`vertexNormals` inspect, while `repair`/`smooth`/`subdivide`/`decimate`/`thicken` modify geometry (decide preconditions before applying them). Join independently built open panels into a watertight solid without Boolean cuts with `sewSurfaces` (or `mesh.sew`), passing an explicit tolerance and checking `report.unmatchedEdges`, `gaps`, `overlaps` and `ambiguous`. Name faces, edges, vertices or boundary loops with `mesh.select(name, criteria, options?)` and re-resolve across parameter edits and edits with `mesh.resolveSelection(handle, options?)` (or `resolveSelection`); check `status` and `candidates` — `lost` never redirects and `ambiguous` lists every match. Use [export](../tsculpt-export/SKILL.md) for deliverables. Report the source, actual outputs, assumptions and checks performed.

Keep a single tessellation-first workflow: contours, curves and primitives are sampled to vertices when constructed, booleans/lofts/extrusions consume those vertices, and mesh processing changes triangles afterward. Set `grain`/`segments`/generation controls before the operation whose fidelity matters rather than expecting a later step to resample. When a workflow combines steps (project a footprint, then thicken; section a solid, then extrude the contour; shell then cut drains), name each step's input/output type (mesh vs contour vs open patch) before chaining. Where an operation takes a named collection — loft section `holes`, mating `features` or fillet radius stations — pass either the existing positional array or a keyed record whose own enumerable keys supply ids (record values omit `id`; empty keys/non-object values/inline ids throw with collection/key context; order is irrelevant; empty record equals empty array; inherited properties are ignored). The public types `NamedCollection<T>` and `NamedOrAnonymousCollection<T>` describe these unions, so narrow with `Array.isArray` before calling array methods on an option field.

Use model diagnostics for explicit checks: import `assert`, `warn` and `info` from `tsculpt`. `assert(condition, message)` records an error when falsy, `warn(condition, message)` records a warning, and `info(message)` records an informational finding; they never throw or alter geometry, stay quiet when true, and appear in CLI stderr, the viewer's expandable diagnostics status and Press demos. Automatic producers (constraint solves, assembly checks, `analyze()`, compensation warnings) accept per-call `diagnostics: 'auto' | 'warn' | 'silent'` to downgrade intentional errors or suppress expected findings. Models need no diagnostic context: return geometry, lazy `Computed` chains or awaited operations and TSculpt keeps the evaluation scope live through implicit resolution and framework-managed work. Detached, unawaited user callbacks outliving evaluation have no attribution guarantee. See the validation and mechanical skills for producer-specific details.

Use `note` for author-facing Markdown guidance: import `{ note }` from `tsculpt` and write ``note`...` `` with interpolation. File-level calls outside exported functions appear for every export; calls inside an exported function belong to that model and its parameter values. Put expected-behavior notes before checks that can fail, keep duplicates identical, and prefer headings plus short paragraphs. Notes render in the viewer's Notes section between Parameters and Status, preserve headings, dedupe after indentation/whitespace normalization, disable raw HTML and allow safe links. Repeated calls in one preview outcome and reused computation branches keep their notes visible.

The example rests on Z=0 and measures 40 × 24 × 6.

## Working example

Save as `src/part.sculpt.ts` in the project and run `npx tsculpt compile src/part.sculpt.ts -f stl -o part.stl`. Use a fresh filename when needed.

```ts
import { assert, box, info, v3, warn } from 'tsculpt'

export default function part() {
  const block = box({ radius: v3(20, 12, 3) })
  assert(block, 'box was created')
  warn(true, 'no thin-wall warning')
  info('part built for 40 x 24 x 6 mm stock')
  return block.translate(v3(0, 0, 3))
}
```
