---
name: tsculpt-export
description: "Use the npm tsculpt CLI to select scene functions, override parameters, preview files and export STL, OBJ, AMF, X3D, DXF, 3MF or separate multipart files (not SVG via compile — see body); validate exports and repair meshes before delivery."
---

# Compile and export tsculpt models

Look up signatures, option types, and methods in the local [tsculpt API reference](../tsculpt-modeling/api-reference.md).

Run in the consuming project. Check `tsculpt.config.json` for default parameters. Create output directories first. Specify both format and filename. Avoid redirecting binary stdout into logs.

```sh
npx tsculpt compile src/part.sculpt.ts -e small --params '{"radius":4}' -f stl -o small.stl
npx tsculpt compile src/part.sculpt.ts -f obj -o main.obj
npx tsculpt dev -d . -e small
```

CLI reference (verify with `npx tsculpt compile --help` / `npx tsculpt dev --help` in the installed version): `compile <file>` takes `-o/--output`, `-f/--format`, `-e/--export`, `--params <json>`, `-c/--config`; `dev` takes `-d/--dir`, `-e/--export`, `-p/--port`, `-h/--host`, `-c/--config`. Formats: `stl` (default, binary, for slicers), `obj`, `amf`, `x3d`, `dxf` (3D faces), `3mf` (named millimeter 3MF project with embedded placement manifest; single mesh or a multipart scene returning `{ parts, placements }`), and `separate` (multipart part files plus `placement-manifest.json` in an output directory; not supported by batch compilation). All of these are available from the CLI, and the dev viewer offers STL/OBJ/AMF/X3D/3MF; `svg` — accepted as a flag name but `compile` passes a 3D mesh while the SVG serializer needs 2D geometry, so it fails; for a flat footprint, `project()` the mesh to a contour and extrude/thicken it instead (see [validation](../tsculpt-validation/SKILL.md) and [modeling](../tsculpt-modeling/SKILL.md)). STL/OBJ preserve source coordinates and winding in both browser and CLI exports; if a part arrives rotated/mirrored, check the receiver's import axis settings. For multi-part 3MF/separate exports, pass part `id`/`name`, optional `assemblyTransform`/`printTransform` frames and a safe sidecar `manifestName`; duplicate IDs, unresolved part references, non-finite transforms and manifest-name collisions reject before writing. See `exportMultipart`/`readMultipart3mf` in the API reference.

Each selected export must be a function returning a mesh. For “not a function” check spelling, default versus named export and whether the file exported a value directly. For missing output check the exit code, write access and relative paths. Verify actual file contents and reopen with a compatible reader. Confirm serializer support for the requested geometry before promising a drawing. Preserve the editable TypeScript alongside requested artifacts.

Before delivering, validate the built mesh, not just the file: resolve it and run `analyze()` (see [validation](../tsculpt-validation/SKILL.md)); if it is not printable, repair in the sculpt with `repair({fillNonPlanarHoles?, separateNonManifoldFans?})`, inspect `report.issues`, recompile, and re-check. The packaged CLI includes mesh repair, so a repaired-in-code model compiles the same from `npm` installs. Preview-only optimizations (preview caching, streaming updates) do not change CLI output — confirm final geometry by compiling the exact export/params you ship. CLI geometry commands print model diagnostics at or above `--verbose <info|warn|error>` (default `warn`): warning and info findings keep the output successful, while any error finding rejects the compile and leaves the output file absent or untouched after printing all findings. JSDoc model notes are static documentation and never appear in stderr. Migrate model checks from `console.warn` to `assert(condition).error`/`.warn`/`.info` and the `info`/`warn`/`error` tagged templates, and use per-call `diagnostics: 'warn' | 'silent'` for intentional automatic findings; see [model diagnostics](../../press/docs/model-diagnostics.md) in the project docs when available.

## Working example

Save as `src/part.sculpt.ts` in the project and run `npx tsculpt compile src/part.sculpt.ts -f stl -o part.stl`. Use a fresh filename when needed.

```ts
import { type Decimal, sphere } from 'tsculpt'

export default function main() {
  return sphere({ radius: 8 })
}

export function small({
  /** Radius */
  radius = 3 as Decimal<0.1, 100>,
} = {}) {
  return sphere({ radius })
}
```
