# Graph backend evaluation (task 1.3)

## Selected: existing TypeScript BigInt primitives

- **Source identity:** `src/core/target-coverage.ts` converts the original IEEE-754
  binary inputs to exact rational values. `projectedCoverageFromSource` projects
  target triangles with rational 3D arithmetic, so gaps that would collapse in
  double projection remain distinct. Finite constraints are split and intersected
  with homogeneous `bigint` arithmetic; shared vertices use reduced rational
  keys, and the subdivision/graph stages retain canonical IDs through lifting.
- **Correctness:** Orientation, containment, line intersection and segment
  membership use exact integer predicates. Exact projected coverage is the
  independent source-level oracle; the double clipped-subtraction coverage path
  remains as a cross-check/oracle on supported inputs. The regression matrix
  covers rotated near-ULP gaps, large target extents, tiny profiles/holes,
  translated thin switches, heightfields and genuine steps.
- **Browser and Node viability:** Native `bigint` is available in Node and all
  supported browsers; there is no WASM payload, native addon or worker
  requirement. Arithmetic is synchronous inside the existing computed geometry
  pipeline.
- **Licensing:** Existing project code; no new third-party dependency or
  copyleft obligation.
- **Timing/memory/output growth:** Measured in the local vitest/tsx
  environment on the quadratic/sine heightfield matrix: 6 cells (72 triangles)
  produces 144 cap/wall faces in a few milliseconds; 10 cells (200 triangles)
  ~34–119 ms and ~396–480 faces; 20 cells (800 triangles) ~80–280 ms and
  ~1076–1200 faces; 30 cells (1800 triangles) ~1.1 s and 2048 faces, with peak
  RSS ~246 MB measured by `/usr/bin/time -v` (includes the tsx/vitest
  toolchain). Peak memory is dominated by the exact rational cell/vertex maps,
  which scale with the number of arrangement cells; shifted and translated
  grids keep the same face counts within rounding of the represented input
  dimensions.
- **Identical-output kernel comparison:** The BigInt exact-projection coverage
  and subdivision kernels were cross-checked against the double clipped
  coverage/subdivision path on the small fixtures and against an independent
  clipped-triangle integral oracle on shifted 30-cell quadratic and 20-cell
  sine heightfields; face counts, watertight/orientation checks and volumes
  agree within `1e-5` relative. Clipper2 was not added to the project, so no
  identical-output kernel comparison could be run; that dependency would need
  a new WASM build, scaled-integer input conversion and source-label plumbing
  before any comparison is possible.

## Reference: CGAL 2D Arrangements

CGAL would provide a mature exact arrangement implementation with source labels
and DCEL traversal, but its distribution terms are GPL and it is not directly
viable in the browser/TypeScript build without a native or WASM bridge. That is
a concrete blocker to shipping it in the current MIT-licensed, browser-first
package; it remains a useful offline reference for cross-checking small
arrangements if the licensing/packaging question is resolved.

## Rejected unless proven: Clipper2 WASM

Clipper2 WASM would add binary payload and async initialization, uses integer
scaled inputs rather than exact IEEE binary rationals, and does not provide
source-face identity or the exact predicates required for the coverage
uncertainty/source-identity contract. It was not selected.
