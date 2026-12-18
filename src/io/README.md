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
JSCAD from the vertices), applying the existing Y/Z swap and winding reversal.
Indexed (`vertices` + index faces) and explicit-triangle inputs of the same
mesh therefore export equivalent geometry.
