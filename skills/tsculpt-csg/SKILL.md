---
name: tsculpt-csg
description: "Cut and join tsculpt solids with mesh booleans (union, difference, intersection, hull, cutByPlane). Diagnose missing holes, slivers, disconnected features and non-closed boolean results."
---

# Cut and join solids with tsculpt booleans

Look up signatures, option types, and methods in the local [tsculpt API reference](../tsculpt-modeling/api-reference.md).

Interpolate actual meshes in the tagged template. Use | for union, - for difference and & for intersection. Parenthesize mixed expressions. Group cutters with `union(a,b)` when they affect the same stock. Choose whether a cut should pass through added bosses before ordering the operations. The function forms `union(...)`, `subtract(a,b)`, `intersect(a,b)` and `hull(...)` (and mesh methods `.union()/.subtract()/.intersect()/.hull()`) are equivalent; use whichever reads clearer for multi-operand work. The `mesh` tag returns `Computed<AMesh>` and defers operand resolution and evaluation until computation; interpolations are tracked dependencies (invalidating an operand invalidates the expression), errors reject computation, and `+` translates rather than unions — use `|` for union. Return the expression directly from a sculpt; in TypeScript resolve it explicitly with `.compute()` or `resolveComputable`, never bare `await` (which returns the wrapper).

Extend through-cutters beyond both faces. Keep blind cut bottoms at the specified depth. Give joined solids real overlap inside the intended envelope. If a boolean fails, compile the stock and cutters separately, verify shared coordinates, then restore one operation at a time. Avoid coincident walls and tangent-only joints. Operands are already-tessellated meshes: booleans consume their triangles and inherit their approximation. Set `grain` or per-shape `segments` before cutting; to smooth a curved result, rebuild the operands at a finer density instead of expecting the boolean to refine them.

Boolean results over closed solids in transverse contact are printable by default and need no manual `repair()`: the adapter cleans backend output before returning it — dropping zero-area faces and invalid/repeated indices, welding seam vertices computed independently on each side of a cut (tolerance scaled to the model, reusing exact coordinates never snapping), eliminating T-junctions/split edges by splitting faces at existing vertices, merging coplanar fragments, and repairing winding disagreements. For the ts-csg WASM backend the whole operation — including cleanup and coplanar simplification — runs in one packed Rust compute call; TypeScript cleanup runs only on the JSCAD fallback path (the adapter logs `[ts-csg] ... Rust cleanup left unresolved defects` and returns the Rust mesh without recompute when diagnostics still report defects). A BSP depth-cap truncation rejects the operation instead of returning incomplete geometry. Still verify closure rather than trusting a clean preview: resolve the result and run `analyze()` (see [validation](../tsculpt-validation/SKILL.md)) — a closed result has every undirected edge shared by exactly two faces traversed in opposite directions (at identical float32 coordinates in STL), positive signed volume, and no degenerate/invalid faces. If counts remain unresolved after cleanup — the adapter logs `[ts-csg] ... unresolved counts after cleanup` naming boundary/non-manifold/orientation/degenerate counts and returns the mesh without throwing — or `analyze()` still reports split edges / `inconsistent-orientation` / `not-watertight`, the cut did not close: look for a cutter that stops inside a face, a plane that crosses the tip in more than one loop or clears other features, coincident/tangent contact, or operands that were open. Exact-coincidence contacts (a cutter surface passing exactly through operand corners/edges, e.g. a rotated cylinder whose surface contains a box-face diagonal) can leave a diagnosed count-4 non-manifold edge that cleanup cannot resolve — nudge the overlap/angle off the exact coincidence instead of repairing blindly. To truncate along an exact plane, either subtract a spanning box whose face lies on that plane (it must clear the solid's other features) or intersect with a keep-box, then re-check closure. `cutByPlane(normal, origin?)` clips to the positive half-space (normal side, boundary included) and caps the cut toward the negative normal — the direct form of a planar truncation; a zero/non-finite normal throws, as does a non-finite origin (a zero/default origin is valid). For a non-closed result, isolate the first failing operand pair and fix coordinates/overlap there before re-adding the rest; use `repair()` only on the result after the operands themselves are sound.

The example creates a fork by cutting a slot open at the positive X end and drilling the opposite end.

## Working example

Save as `src/part.sculpt.ts` in the project and run `npx tsculpt compile src/part.sculpt.ts -f stl -o part.stl`. Use a fresh filename when needed.

```ts
import { box, cylinder, mesh, v3 } from 'tsculpt'

export default function fork() {
  const stock = box({ radius: v3(20, 10, 2) })
  const slot = box({ radius: v3(11, 4, 3) }).translate(v3(11, 0, 0))
  const pin = cylinder({ radius: 3, height: 6, center: v3(-12, 0, 0) })
  return mesh`${stock} - (${slot} | ${pin})`
}
```
