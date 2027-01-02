# tsculpt expression language

A tagged template evaluates a modeling expression. Choose the tag by the value you want back. A vector expression can place a profile, and the profile can become part of a solid. Import each tag you use from `tsculpt`.

## Choose a tag

| Tag | Result | Example |
| --- | --- | --- |
| `v2` | A synchronous `Vector2` | `` v2`(3, 0) @ 90°` `` gives approximately (0, 3). |
| `v3` | A synchronous `Vector3` | `` v3`[1 2 3] * (2, 1, 1)` `` gives (2, 2, 3). |
| `vector` | A computed vector whose dimension follows the expression | `` vector`2 * ${offset}` `` preserves the dimension of a 2D or 3D offset. |
| `contour` | A computed 2D profile | `` contour`${outline} - ${hole}` `` cuts a hole in a profile. |
| `mesh` | A computed 3D mesh | `` mesh`${body} - ${tool}` `` cuts a solid with another solid. |

The ordinary function calls `v2(3, 0)` and `v3(1, 2, 3)` construct coordinates directly. Use backticks when you want the parser to evaluate operators. The `v2` and `v3` tags check the dimension of their result synchronously. The general `vector`, `contour`, and `mesh` tags return computed values (`Computed<Vector>`, `Computed<AContour>`, `Computed<AMesh>`) for concrete, promised, and computed interpolations alike, and defer operand resolution and expression evaluation until computation. Chain transforms on a mesh expression or pass a contour expression into extrusion before computing it.

## Getting a concrete result

A computed tag result is not a promise: `await` on it returns the wrapper, not the geometry. Resolve it explicitly with `.compute()` or `resolveComputable` when TypeScript needs the concrete value:

```ts
const solid = await mesh`${body} - ${tool}`.compute()
const vec = await resolveComputable(vector`2 * ${offset}`)
```

Evaluation errors — invalid syntax, bad operator operands, or a result of the wrong type — reject the computation instead of throwing at tag creation. The operators, precedence, and concrete `v2`/`v3` constructors are unchanged. `+` with a mesh operand translates; use `|` for union. A sculpt function can return a mesh expression directly; the viewer and CLI resolve it at the evaluation boundary.

## Literals and interpolation

- Write numbers directly, including decimals and scientific notation such as `0.5` and `1e-3`. Prefix `-` negates a number or vector.
- Use `(x, y)` or `(x, y, z)` to compose coordinates from numeric expressions. For example, `` v2`(${width} / 2, 0)` `` computes an X offset. Space-separated bracket literals such as `[1 2 3]` are a shorthand for fixed numeric coordinates.
- Angles use radians. `pi` and `π` mean π. `deg` and `°` mean π/180. Adjacent factors multiply, so `90°`, `90deg`, and `pi/2` all express a quarter turn.
- Use `${...}` to supply a TypeScript value. Interpolations pass the value itself. Create shapes and call TypeScript functions inside an interpolation or before the template. For example, `` mesh`2 * ${box({ radius: 5 })}` `` scales a new box.

## Operators and precedence

Read the table from tightest binding to loosest. Operators on the same row share a precedence level. Use parentheses to group operations explicitly, especially when mixing union and intersection.

| Operators | Meaning |
| --- | --- |
| Prefix `-` | Negate a scalar or reverse a vector. |
| `*`, `/`, implicit multiplication | Multiply factors or divide by a scalar or component-wise vector divisor. A scalar scales every axis. A vector scales each matching axis independently. A product can scale one geometry. |
| `@` | Rotate around the origin. For a profile or 2D vector, supply an angle. For a mesh or 3D vector, supply a rotation vector whose direction is the axis and whose length is the angle in radians. For example, `(0, 0, pi/2)` turns about positive Z. |
| `+`, binary `-` | Add vectors or translate geometry by a vector. Subtract numbers, subtract equal-dimension vectors, or cut one geometry from another of the same kind. For scalar addition, use TypeScript interpolation such as `${width + clearance}`. |
| `,` | Compose two or three numbers into a vector. Parenthesize the coordinates when using a vector as an operand. |
| `&`, `\|` | Intersect or union contours with contours, or meshes with meshes. |

### How grouping changes a cut

```ts
import { box, cylinder, mesh } from 'tsculpt'

const m1 = box({ radius: 5 })
const m2 = cylinder({ radius: 2, height: 30 })
const anum = 2

export const literal = () => mesh`2 * ${m1} - ${m2}`
export const parameter = () => mesh`${anum} * ${m1} - ${m2}`
export const scaleAfterCut = () => mesh`${anum} * (${m1} - ${m2})`
```

The first two exports produce the same part: multiplication scales the box first, then subtraction cuts a radius-2 bore. The third cuts the original box first and doubles the whole result, including the bore radius. A scalar factor can appear on either side of the mesh.

## From coordinates to an exported solid

Save this complete example as `src/parts/plate.sculpt.ts`. The rotated 2D vector places the hole five units above the center. Extrusion gives the plate thickness, and the 3D vector raises the finished mesh by two units.

```ts
import { circle, contour, linearExtrude, mesh, square, v2, v3 } from 'tsculpt'

export default function plate() {
  const offset = v2`(5, 0) @ 90°`
  const outline = square({ size: 20 })
  const hole = circle({ radius: 2 })
  const profile = contour`${outline} - (${hole} + ${offset})`
  const solid = linearExtrude(profile, { height: 4, center: true })
  const lift = v3`(0, 0, 4 / 2)`
  return mesh`${solid} + ${lift}`
}
```

Open **parts → plate** in the dev viewer, or run `npx tsculpt compile src/parts/plate.sculpt.ts -o plate.stl`.

## Diagnosing an expression

If a tag reports an unexpected result type at compute time, check the last operation: subtracting two numbers yields a scalar, while subtracting two meshes yields a mesh. For a vector dimension error, use an XY offset with a contour and an XYZ offset with a mesh. If a translation moves the cutter along with the body, group the body and its offset before the cut: `` mesh`(${body} + ${offset}) - ${tool}` ``.
