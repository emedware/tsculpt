<p align="center">
  <img src="https://raw.githubusercontent.com/emedware/tsculpt/main/public/tsculpt.svg" width="96" height="96" alt="TSculpt logo" />
</p>

# TSculpt

[![npm version](https://img.shields.io/npm/v/tsculpt.svg)](https://www.npmjs.com/package/tsculpt)
[![npm downloads](https://img.shields.io/npm/dm/tsculpt.svg)](https://www.npmjs.com/package/tsculpt)
[![Support on Ko-fi](https://img.shields.io/badge/Support-Ko--fi-ff5e5b?style=for-the-badge&logo=kofi&logoColor=white)](https://ko-fi.com/emedware)

> 📚 [Documentation](https://tsculpt.emedware.dev)


A TypeScript-based 3D mesh generation library with CLI support for compiling sculpt files and a development server for interactive mesh editing with HMR model preview.

## How tsculpt represents geometry

tsculpt is **tessellation-first**: curves and curved primitives are sampled into vertices when they are constructed, and every later operation works on those vertices. It does not keep exact analytic curves or a B-rep kernel that is converted to a mesh only at export time.

- `circle`, curves (`bezier`, `catmullRom`, `bspline`), curved 3D primitives, fillets and extrusion paths choose their vertex counts from `generation.grain` (default `0.5`, the chordal tolerance control), per-constructor `segments`, or `generation.maxEdgeLength`.
- 2D booleans, offsets, triangulation, fillets and other contour operations consume the contour's polygon vertices; 3D booleans, extrusions, transforms, sections and repairs consume the mesh's triangles and vertices.
- Precision is fixed **before** operations: results inherit operand approximation and cannot be re-tessellated without rebuilding from the source. Curved surfaces may undershoot nominal bounds; choose density for the smallest feature up front.
- Every intermediate result is concrete vertex/mesh data, so computation nodes cache resolved geometry and reuse unchanged branches; the computed runtime re-evaluates branches whose inputs or parameters were invalidated.
- Output serializes the tessellated geometry (STL, OBJ, AMF, X3D, DXF) with no B-rep/STEP/IGES/NURBS exchange. See the [geometry model](press/docs/geometry-model.md) for the full explanation and trade-offs.

## Installation
Requires Node.js 22.12 or later. TSculpt supports TypeScript projects using
`moduleResolution: "bundler"` or `"NodeNext"`.

```bash
npx tsculpt init
npm run dev
```

`npx tsculpt init` adds tsculpt to `package.json` and runs `npm install`. Open the printed URL and select a model from `src/**/*.sculpt.ts` to preview it or export it as STL or OBJ. If your project already has a `dev` script, start the viewer with `npx tsculpt dev`. The npm package includes the WASM backends.

## Agent skills

From the project where you installed tsculpt, run

```sh
npx tsculpt skills install
```

This copies eight bundled skills to `.agents/skills/` in the current directory.
Start with `tsculpt-modeling/SKILL.md` for the workflow. The versioned reference
at `.agents/skills/tsculpt-modeling/api-reference.md` documents the public
`tsculpt` and `tsculpt/core` exports, including signatures, option types,
overloads and public class members. It also ships at
`node_modules/tsculpt/dist/api-reference.md`.
For Claude Code use `npx tsculpt skills install --dir .claude/skills`.
Choose any project skills directory with `--dir`. Reload your agent if necessary.
Try “Use $tsculpt-modeling to create an 80 × 50 × 4 mm mounting plate
with four 5 mm through holes, then compile it and check the dimensions.”

Start with [modeling](skills/tsculpt-modeling/SKILL.md). The other skills cover
primitives, CSG, profiles, parametric controls, mechanical fits, validation and export.
Each includes a runnable scene. The validation skill includes a binary STL checker.

Installation skips existing skill directories. After updating the npm dependency,
review local edits before running `npx tsculpt skills install --force` to replace
bundled files. The installer leaves unrelated files alone. Installing the npm
dependency itself does not change your agent settings.

## Usage

### Write a parametric sculpt

Save this as `src/parts/washer.sculpt.ts`. Open **parts → washer** in the dev viewer, change **Bore diameter**, and choose **Export → Export STL** to download the displayed model.

```ts
import { circle, contour, type Decimal, linearExtrude } from 'tsculpt'

export default function washer({
  'Bore diameter': bore = 6 as Decimal<2, 12>,
} = {}) {
  const rim = circle({ radius: 10 })
  const hole = circle({ radius: bore / 2 })
  const profile = contour`${rim} - ${hole}`
  return linearExtrude(profile, { height: 3, center: true })
}
```

The two circles define a flat profile. Subtraction cuts the bore, and extrusion gives the washer its thickness. The literal property name supplies the viewer label and CLI parameter key. To export an 8-unit bore from the same file, run:

```sh
npx tsculpt compile src/parts/washer.sculpt.ts --params '{"Bore diameter":8}' -o washer.stl
```

### Read and write DSL expressions

Use `v2` and `v3` to calculate coordinates, `vector` for a vector of either dimension, `contour` for a 2D profile, and `mesh` for a 3D solid. All five tags use the same expression language.

```ts
const direction = v2`(1, 0) @ 90°`             // approximately (0, 1)
const drilled = mesh`2 * ${body} - ${cutter}`  // scale the body before cutting
```

See the [DSL reference](press/docs/dsl.md) for all five tags, operands, operators, precedence, and a complete sculpt that combines vector, profile, and solid expressions.

### Configuration

tsculpt can be configured using a `tsculpt.config.json` file in your project root:

```json
{
  "defaultExport": "default",
  "defaultFormat": "stl",
  "outputDir": "./output",
  "sculptDir": "src",
  "port": "5573",
  "host": "localhost",
  "defaultParams": {
    "size": 10,
    "radius": 5
  }
}
```

Configuration options:
- `defaultExport` - Default export name to use
- `defaultFormat` - Default output format (stl, obj, amf, dxf, svg, x3d)
- `outputDir` - Default output directory
- `sculptDir` - Directory containing sculpt files (default: current directory; `tsculpt init` sets `src`)
- `port` - Default port for dev server
- `host` - Default host for dev server
- `defaultParams` - Default parameters for sculpt functions

CLI options override config file values.

**Config file discovery and formats:** without `-c`, the CLI searches the
current directory (in order) for `tsculpt.config.js`, `tsculpt.config.cjs`,
`tsculpt.config.mjs`, `tsculpt.config.json`, then `tsculpt.config.ts`, and
falls back to the built-in defaults (`defaultFormat: "stl"`, `sculptDir: "."`,
`port: "5573"`, `host: "localhost"`) when none exists. All of these formats
are actually evaluated: JSON is parsed, `.cjs` uses `module.exports`, `.mjs`
(and `.js` when the nearest `package.json` has `"type": "module"`, following
Node's own rule; otherwise `.js` is CommonJS) uses a default export, and
`.ts` configs are transpiled with the `typescript` dependency and evaluated
from a short-lived temp module beside the config, so relative imports resolve
as they would from the config itself. Explicit configs may also be `.mts`
(ESM) or `.cts` (CommonJS, evaluated in place without a temp module), and any
config's exported value may be a (possibly async) function returning the
config object. Values from the config are merged over the defaults above.

**Explicit config (`-c`/`--config`):** the given path is honored exactly —
that file is loaded, whatever its name (`-c ./configs/prod.json` works).
Previously the directory of the path was searched for a default-named file.
A missing or unsupported explicit config path is now an error instead of a
silent fall back to defaults, as are evaluation failures and invalid values
(e.g. an unsupported `defaultFormat`, a numeric `port`, or a non-object
`defaultParams`); the error names the config path and the offending key.
A path that names an existing directory still runs the discovery search inside
that directory, so the programmatic `loadConfig(dir)` form and the earlier
`-c <dir>` usage keep working. Unknown keys are ignored with a warning (so a
copied `tsculpt.config.example.json` carrying a `$schema` key still loads).
Compatibility: projects that relied on `.js`/`.cjs`/`.ts` configs being
silently ignored, on invalid configs falling back to defaults, or on `-c`
naming a non-default file being ignored will now see their config applied
(or a load error). Known limits: relative imports in an evaluated config
resolve from the config's directory (ESM relative imports need explicit
extensions, as under plain Node), and TS configs are transpiled without
type-checking. Programmatic loads are cached per resolved config path and
re-evaluated when the config file changes (edits to modules a config imports
do not invalidate that cache), so loading a different config later in the
same process never reuses an earlier config's values.

### Geometry backend selection

All geometry entry points — browser, worker, and CLI — register their
algorithm backends using one shared, explicit preference order
(`RUNTIME_ALGORITHMS` in `src/core/ts/algorithmPolicy.ts`):

```
ecmaPoly → earcut → ts-csg → clipper2 → ts-extrude → jscad
```

Registration is first-wins per capability, so for 3D booleans
(`union3`/`intersect3`/`subtract3`/`hull3`) the **ts-csg WASM backend is
selected** and JSCAD, last in the order, contributes only the capabilities
nothing earlier provides. There is one explicit runtime fallback, inside the
ts-csg service: if the WASM module cannot be loaded or initialized, the
boolean is dispatched to JSCAD instead, a single `console.warn` diagnostic
(`ts-csg WASM failed to initialize; falling back to JSCAD for 3D booleans`)
identifies the fallback, and the failure is latched for the rest of the
process (initialization is attempted once and cached). Errors thrown by the
WASM boolean computation itself are *not* initialization failures: they
propagate to the caller and do not reroute to JSCAD. Fake test services
(`op3.tester`, `op2.tester`) are used only by computation unit tests and
never appear in a runtime order.

The order is consumed, not copied: the browser and `tsculpt dev` pass
`RUNTIME_ALGORITHMS` to the Vite DI plugin, and the worker and the bundled
CLI compiler iterate it over a name-keyed registry (`src/algorithms/registry.ts`).

Calling the registration more than once in a process (e.g. duplicate
worker/browser injection, or repeated CLI compiles) is idempotent: the
first registration wins and later calls are no-ops. Unrelated DI failures
are not swallowed — a first registration that throws or rejects commits
nothing and can be retried.

#### Real-backend integration tests

Test types are split into two tiers, each runnable through one command across
every type (unit, integration, browser e2e, Rust, and — in CI — the packaged
release suites):

| Tier | Command | What runs |
|---|---|---|
| Smoke | `npm run test:smoke` | fast tier: unit tests (skips `*.ci.test.ts`), non-heavy integration files, two browser smoke specs, Rust workspace (~20s) |
| CI | `npm run test:ci` | full tier: all unit + integration tests (including benchmark/profile/feature-demo suites), full e2e, packaged skills/init/CLI suites, Rust workspace |
| All | `npm run test:all` | smoke tier followed by the full CI tier |

The underlying suites never overlap:

| Suite | Command | Backends | Needs WASM? |
|---|---|---|---|
| Fast facade | `npm test` / `npm run test:unit` | fake `op3.tester`/`op2.tester` + earcut/ecmaPoly | No |
| Real-backend integration | `npm run test:integration` | full `RUNTIME_ALGORITHMS` (real ts-csg / ts-extrude / ts-math / clipper2 WASM) | **Yes — fails fast if missing** |

`npm run test:smoke` sets `TSCULPT_TEST_TIER=smoke`: the facade suite skips
`*.ci.test.ts` stress regressions, and the integration config skips the heavy
CI-only files (`benchmark`, `brick-stage-profile`, `feature-demos`,
`reduction-strategies`). Plain `npm test` and `npm run test:integration`
always run their complete suites. Direct smoke variants are also available
per type: `test:unit:smoke`, `test:integration:smoke`, `test:e2e:smoke`.

```bash
npm run build:wasm && npm run build:wasm:math && npm run build:wasm:csg  # required artifacts
npm run test:smoke         # fast loop across all test types
npm run test:integration   # full backend identity, CSG booleans, extrusion, transforms, ts-math, STL/OBJ round trips
npm run test:rust          # native ts-extrude + ts-math cargo tests (15 tests)
```

The integration suite (`vitest.integration.config.ts`, tests in
`src/integration/*.integration.test.ts`) sets `TSCULPT_REAL_BACKENDS=1`, so
`vite.config.ts` registers the full runtime order instead of the fakes, and
`src/integration/requireWasm.ts` (globalSetup) fails the run with a clear
error when a required `.wasm` artifact is absent — it never silently skips
or falls back to fakes/JSCAD. Backend identity is asserted explicitly (e.g.
`CsgResultMesh`/`ExtrusionMesh` result types and the absence of the
`falling back to JSCAD` warning), with analytic fixtures (extents/volumes
of known boxes) rather than face counts, since CSG backends subdivide
faces. Native Rust tests live in `crates/ts-extrude` and `crates/ts-math`
(run with `npm run test:rust`); `crates/ts-csg` keeps its own
`cargo test` suite.

Known backend limit recorded by these fixtures (not addressed by any change
listed under `openspec/changes/`): `extrudeParallelWasm` yields no faces for
a 2-sample sweep. (The ts-csg hull fixture formerly recorded a degenerate
≈0 volume vs the analytic 12; it now asserts the exact analytic volume.)

For the two overlapping boxes in the integration fixtures, the ts-csg
backend returns volumes of 12 for union, 4 for intersection, and 4 for
subtraction. The intersection is a closed slab. Its clipped faces share
edge subdivisions, so each edge has two triangles with opposite winding.

Boxes that touch only along a face have an empty solid intersection.
Subtracting a box that touches only part of a face preserves the first
box's boundary and volume. Union with an empty mesh preserves the other
solid, and intersection with an empty mesh returns an empty mesh.

### CLI Commands

tsculpt provides the following CLI commands:

#### Create and Init Commands

`tsculpt create <directory>` scaffolds a new project: it creates the directory and
a `package.json` (`private: true`, `"type": "module"`), then runs the same setup
as `tsculpt init`.

```bash
tsculpt create my-part
cd my-part
npm run dev
```

`tsculpt init` prepares the current directory. If there is no `package.json`,
it runs `npm init -y` first. It then performs the following setup.

- Adds `tsculpt` to `dependencies` (unless already listed) and runs `npm install`
  when it is not installed in `node_modules`. The dependency is written as
  `^<installed tsculpt version>` unless `--dep <specifier>` overrides it.
- Adds a `dev` script (`tsculpt dev`) without overwriting an existing `dev` script.
- Creates `tsculpt.config.json` (with `sculptDir: "src"`), `tsconfig.json`
  (including `src/**/*.ts`), a starter `src/model.sculpt.ts` (only when the
  project has no `*.sculpt.ts` or former `*.tsculpt.ts` files), and a
  `.gitignore` containing `node_modules/` and `output/`. Existing files are
  never overwritten; missing `.gitignore` entries are appended.
- Copies the bundled agent skills into `.agents/skills` (use
  `--skills-dir .claude/skills` for Claude Code).

Both commands are idempotent and never overwrite existing scripts, files or
sculpts. They accept `--no-install` (record the dependency but skip
`npm install`), `--no-skills`, `--skills-dir <directory>`, `--force` (refresh
bundled skill files) and `--dep <specifier>`. `init` leaves an existing
package's `"type"` unchanged; `create` writes `"type": "module"` for the new
package. When run inside the tsculpt package itself, `init` skips adding
tsculpt as its own dependency.

#### Compile Command

Compile a sculpt file to various 3D mesh formats:

```bash
# Compile to STL (default)
tsculpt compile src/my-part.sculpt.ts -o output.stl

# Compile to OBJ
tsculpt compile src/my-part.sculpt.ts -o output.obj -f obj

# Compile with parameters
tsculpt compile src/my-part.sculpt.ts -o output.stl --params '{"radius": 10, "height": 5}'

# Supported formats: stl, obj, amf, dxf, svg, x3d
```

Sculpt files use the `.sculpt.ts` extension. Former `.tsculpt.ts` files are
still recognized by `tsculpt dev` and can be compiled as before.

**Options:**
- `-o, --output <file>` - Output file path (default: stdout)
- `-f, --format <format>` - Output format (stl, obj, amf, dxf, svg, x3d)
- `-e, --export <name>` - Export name to use (default: default export)
- `--params <json>` - Parameters as JSON string
- `-c, --config <path>` - Path to config file, honored exactly (default: discovered `tsculpt.config.*`; see Configuration above)

**Packaged CLI and boolean sculpts:** `compile` registers the runtime
geometry backends (shared order above) once before evaluating the sculpt,
and bare `tsculpt` / `tsculpt/core` imports in the sculpt are rewritten to
the CLI bundle itself, so the sculpt and the CLI share one DI instance and
one set of mesh classes. Compiling a boolean sculpt (e.g.
`box(...).subtract(...)`) through the installed package therefore succeeds
without a second, unregistered DI instance failing with
`No registration done/pending`. This is covered end-to-end by
`npm run test:cli-packaged` (pack → install into a scratch project →
compile a subtraction sculpt and a primitive through the packaged bin).

The packaged-CLI regression also enforces ts-csg output topology for the
through-cut fixture (box minus a through-cylinder): zero degenerate
triangles and no unmatched boundary edges on the exported STL
(`ensure-watertight-csg-subtraction`). General mesh repair is not yet
implemented, so validate other exported meshes before printing.

**Temporary evaluation module:** to evaluate a sculpt, `compile` transpiles
it to a temporary `.mjs` module placed beside the source file (so relative
imports in the sculpt resolve as they would from the source itself) and
imports it via a `pathToFileURL` URL (paths with spaces or `#` are
percent-encoded). Each compilation exclusively creates its own uniquely
named temp file (`model.sculpt.ts.<uuid>.temp.mjs` for a sculpt named
`model.sculpt.ts`, `wx` flag — never overwriting an existing file) and
deletes only that file afterward, including when evaluation throws. This
means concurrent compiles of the same source do not collide, recompiling
after editing the sculpt file itself always evaluates its current source
(no stale cached module for the entry file), and a preexisting file —
including one left at the former predictable `model.sculpt.ts.temp.mjs` path —
is left untouched. Known limit: modules the sculpt imports relatively are
cached by URL within a process, so editing a helper and recompiling
programmatically in the same process can reuse the cached helper; CLI
invocations are one process per compile, so this does not affect the
packaged CLI. Compatibility: nothing observable changes in the compiled
output; the only difference is the temp filename during compilation and
that leftover `model.sculpt.ts.temp.mjs` files from older versions are no
longer overwritten or deleted. The source directory must be writable for
compilation (as before); concurrent processes compiling the same source
each use their own temp file, so no locking is needed.

#### Dev Command

Start a development server for interactive sculpt file editing:

```bash
# Start dev server (default: port 5573, host localhost)
tsculpt dev

# Custom port and host
tsculpt dev -p 8080 -h 0.0.0.0

# Custom sculpt directory
tsculpt dev -d my-sculpts
```

`tsculpt dev` recursively discovers every `.sculpt.ts` file (and former
`.tsculpt.ts`) under the configured sculpt directory — by default `src/` in a
`tsculpt init` project. Files added or removed while the server runs are
picked up in the browser file list.

**Options:**
- `-p, --port <port>` - Port to run on (default: 5573)
- `-h, --host <host>` - Host to run on (default: localhost)
- `-d, --dir <directory>` - Directory containing sculpt files (default: current directory)
- `-e, --export <name>` - Default export name to use (default: default export)
- `-c, --config <path>` - Path to config file, honored exactly (default: discovered `tsculpt.config.*`; see Configuration above)

### Building

For a release, install Rust, wasm-pack and the npm development dependencies.
Both `npm pack` and `npm publish` build the three Rust WASM modules and the library and CLI before packaging.
To check the consumer workflow locally, run `npx playwright install chromium` once, then `npm run test:init`. The test installs the tarball in a fresh project and downloads an STL from the running viewer.

```bash
# Build the library and CLI
npm run build:lib

# Build the web application
npm run build

# Build WASM modules
npm run build:wasm
```

### Development

```bash
# Start the web development server
npm run dev

# Run the fast smoke tier across all test types (unit, smoke integration,
# two browser smoke specs and Rust)
npm run test:smoke

# Run the full CI tier across all test types (all unit/integration, e2e,
# packaged skills/init/CLI suites and Rust)
npm run test:ci

# Run tests (fast facade suite only, fake backends — no WASM needed)
npm test

# Run real-backend integration tests (needs the WASM artifacts; fails if missing)
npm run build:wasm && npm run build:wasm:math && npm run build:wasm:csg
npm run test:integration

# Run native Rust tests for the extrusion and math crates
npm run test:rust

# Run tests with coverage
npm run test:coverage

# Run tests with UI
npm run test:ui

# Run E2E tests
npm run e2e
```

## Sculpt File Format

A sculpt file (`.sculpt.ts`) is a TypeScript file that exports a function returning a Mesh. You can use either a default export or named exports:

```typescript
import { box, sphere, mesh, type Decimal } from 'tsculpt'

// Using default export
export default ({
  'Box size': size = 5 as Decimal<1, 10>,
  'Sphere radius': radius = 3 as Decimal<1, 5>,
}) => {
  const b = box({ radius: size })
  const s = sphere({ radius })

  return mesh`${b} - ${s}`
}

// Or using named exports
export const myShape = ({
  'Box size': size = 5 as Decimal<1, 10>,
}) => {
  return box({ radius: size })
}
```

### Specifying Exports

When using named exports, specify the export name with the `-e` option:

```bash
# Compile a specific named export
tsculpt compile my-model.sculpt.ts -e myShape -o output.stl

# Start dev server with a specific default export
tsculpt dev -e myShape
```

## API Reference

### Core Shapes

- `box({ radius })` - Create a box/cube
- `sphere({ radius })` - Create a sphere
- `cylinder({ radius, height })` - Create a cylinder
- `cone({ radius, height })` - Create a cone
- `torus({ radius, tube })` - Create a torus

### Mesh Operations

- ``mesh`${a} - ${b}` `` - Boolean subtraction
- ``mesh`${a} | ${b}` `` - Boolean union
- ``mesh`${a} & ${b}` `` - Boolean intersection
- `hull(...meshes)` - Create convex hull

#### Convex hull behavior

`hull(mesh, ...more)` returns the complete convex envelope of **all
vertices** across its inputs (in their transformed positions): every input
vertex lies inside or on the result, interior and duplicate vertices do
not change it, and contained meshes leave the envelope unchanged. The
ts-csg backend gathers vertices directly — no boolean union runs first —
and the public `hull(...)` API is unchanged.

For full-dimensional inputs the result is a closed, outward-wound solid
(positive volume, every edge shared by exactly two oppositely-wound
triangles). Inputs with no three-dimensional extent — empty, coincident,
collinear, or coplanar point sets (rank below 3, judged with the hull's
relative tolerance after normalizing by the bounding-box diagonal) —
return **no triangles** rather than a fabricated solid. The 3D hull API
never emits planar surfaces.

### Transforms

- `mesh.rotateX(angle)` / `rotateY(angle)` / `rotateZ(angle)` - Rotate around a coordinate axis by `angle` radians (right-hand rule)
- `mesh.rotate(axis, angle?)` - Rotate around an arbitrary `axis` (a `Vector3`)
- `mesh.translate(vector)`, `mesh.scale(factor)`, `mesh.transform(matrix)` - Translate, scale, apply a `Matrix4`

`rotate(axis, angle)` follows the right-hand rule around the supplied axis
direction. For example, `mesh.rotate(v3(-1, 0, 0), a)` is equivalent to
`mesh.rotateX(-a)`. When `angle` is omitted, the vector length supplies
the angle in radians and the vector direction supplies the axis.
For example, `mesh.rotate(v3(0, 0, -1.5))` rotates around Z by -1.5
radians. A zero axis leaves the mesh unchanged, including when an explicit
angle is given.

Earlier versions treated rotations around the negative X, Y, and Z axes
as rotations around the corresponding positive axes. Sculpts that rely on
the old behavior can preserve it by passing the positive coordinate axis.

### Mesh analysis

`mesh.analyze()` / `analyzeGeometry(mesh)` returns `GeometryStats`: bounding
box, surface area, signed/total volume, watertight/manifold flags, a
`printability` status, and precise `issues` diagnostics.

`printability` is one of `'printable'`, `'not-watertight'`, `'non-manifold'`,
`'inconsistent-orientation'`, or `'degenerate'`. Before classifying a mesh as
printable, analysis checks — locally, independently of total signed volume —
that neighbouring faces traverse every shared edge in opposite directions
(`isConsistentOrientation` / `inconsistentOrientationEdges`; only edges
shared by exactly two faces count, non-manifold edges are reported via
`nonManifoldEdges`), and rejects meshes with out-of-range face indices
(`invalidIndices`), non-finite vertex coordinates (`nonFiniteVertices`), or
zero-area faces (`degenerateFaces`). Zero-area is judged scale-independently
(edge collinearity), so valid small triangles — e.g. a closed cube of side
0.0005 — remain printable. For an otherwise closed, manifold mesh a local
winding conflict takes precedence over the signed-volume check, since
translating such a mesh can flip its (origin-dependent) signed volume
without changing the conflict.
Faces with invalid indices, non-finite coordinates, or zero area are excluded from area/volume/edge totals and reported in
`issues`; invalid/non-finite/zero-area data maps to the existing
`'degenerate'` status. For example, a closed cube with one reversed triangle
still has positive signed volume (6.667 for an origin-centred cube of side 2) but
is now reported as `inconsistent-orientation` instead of `printable`:

```ts
const stats = cubeWithOneReversedFace.analyze()
stats.printability // 'inconsistent-orientation'
stats.isConsistentOrientation // false
stats.inconsistentOrientationEdges // 3
stats.issues // ['inconsistent orientation: 3 edge(s) traversed in the same direction by neighbouring faces']
```

Compatibility: meshes with any of the defects above previously reported
`'printable'` (or were silently partially skipped) and now report
`'inconsistent-orientation'` / `'degenerate'` with diagnostics in `issues`.
Existing status values are otherwise preserved; a fully inside-out mesh
still reports `'degenerate'`. Validation does not exhaustively detect
self-intersecting geometry (e.g. folded-over triangles sharing no edges).

### Extrusions

- `linearExtrude(contour, { height })` - Linear extrusion
- `rotateExtrude(contour)` - Rotational extrusion
- `sweep(pathFn)` - Build a path for `extrude`
- `loft(polygon1, polygon2)` - Build a varying contour for `extrude`

## Known geometry limitation

The reference through-hole subtraction — a box with a centered cylindrical
hole — now exports a closed, consistently oriented mesh; the packaged CLI
regression enforces zero degenerate triangles and no unmatched edges on that
STL (`ensure-watertight-csg-subtraction`). General mesh repair is not yet
implemented, so validate exported meshes before printing.

## License

MIT
