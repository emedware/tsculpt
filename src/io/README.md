# IO

## File reading/generation.

This has no reason to change but file formats can be added or other libraries used to read/write here

## Export output contract

`FileHandler.write(meshData)` is synchronous and returns the complete file
contents as a single `ArrayBuffer` (binary formats) or `string` (text formats).

JSCAD serializers take `(options, ...objects)` and return an array of chunks
(e.g. binary STL returns header, triangle-count, and triangle-record chunks).
`jscadGen` normalizes those chunks in order — text chunks joined with no
separator, binary chunks concatenated respecting each `ArrayBufferView`'s
`byteOffset`/`byteLength` — and rejects mixed chunk types. STL is registered
with explicit `{ binary: true }` options.

Meshes are converted with `poly3.create` / `geom3.create` (planes derived by
JSCAD from the vertices), preserving source coordinates and winding: exported
STL/OBJ vertices are the mesh's `(x, y, z)` unchanged, with outward winding
(positive signed volume for a closed solid). This matches the CLI exporter
(`src/cli/compiler.ts`), so browser and CLI exports of the same sculpt agree.
Indexed (`vertices` + index faces) and explicit-triangle inputs of the same
mesh therefore export equivalent geometry.

## Export orientation compatibility

Browser export previously swapped Y/Z and reversed winding, so downloaded
files had Y/Z-swapped coordinates relative to the source (e.g. a 2×3×4 box at
`(10, 20, 30)` exported with sizes `(2, 4, 3)` and mins `(10, 30, 20)`).
Exports now use source coordinates (sizes `(2, 3, 4)`, mins `(10, 20, 30)`);
consumers that compensated for the old swap must remove that compensation.

Import (`FileHandler.read`) is unchanged: it still swaps Y/Z and reverses
winding, so a tsculpt `write` → `read` round trip does **not** preserve
coordinates — it returns Y/Z-swapped extents. Decode exported files
independently (or with a source-coordinate importer) to verify geometry.
