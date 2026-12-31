# Export formats and orientation

Use **Export** in the dev viewer to download the mesh you just previewed. Use `tsculpt compile` to export from a script or repeat an export with specific parameters.

## Choose a format

| Format | Dev viewer | CLI flag | Geometry and typical use |
| --- | --- | --- | --- |
| STL | Yes | `-f stl` (default) | Binary triangle mesh for slicers and 3D printing |
| OBJ | Yes | `-f obj` | Text mesh with vertices and faces for mesh editors |
| AMF | Yes | `-f amf` | XML triangle mesh for tools that accept AMF |
| X3D | Yes | `-f x3d` | Indexed triangle mesh for X3D viewers |
| DXF | No | `-f dxf` | 3D faces for CAD tools that import mesh geometry |

The CLI accepts the `svg` format name, but compiling a sculpt to SVG fails because the serializer requires 2D geometry and `compile` passes it a 3D mesh. DXF export writes 3D faces. For a flat footprint, start with [mesh projection](./mesh-projection.md).

## Export the quickstart washer

With the [Quickstart](./quickstart.md) washer open, choose **Export → Export STL** to download the preview. From your project root, run either command to export a washer with an 8-unit bore:

```bash
npx tsculpt compile src/parts/washer.sculpt.ts --params '{"Bore diameter":8}' -o washer.stl
npx tsculpt compile src/parts/washer.sculpt.ts --params '{"Bore diameter":8}' -f obj -o washer.obj
```

Open the file in a slicer or mesh viewer. The washer has a 30-unit outer diameter and is 4 units thick.

## Export orientation

STL and OBJ preserve the mesh's source coordinates and triangle winding. Browser and CLI exports of the same model use the same axes. If the part arrives rotated or mirrored, check the receiving application's import axis settings.

## Diagnostics and output files

Geometry-producing CLI commands accept `--verbose <info|warn|error>` (default `warn`) and print model findings at or above that threshold to stderr. Warning and info findings keep the export successful and still write the requested output; any error finding rejects the compile and leaves the geometry output absent or untouched after printing all findings. JSDoc model notes are static documentation and are never printed to stderr. Use `assert(condition).error`/`.warn`/`.info` and the `info`/`warn`/`error` tagged templates for model checks, and per-call `diagnostics` modes to downgrade intentional errors to warnings or suppress expected findings. See [Model diagnostics](./model-diagnostics.md).
