# Raw boolean fixtures

`standard-stud-0.5.bin` and `standard-stud-1.bin` are raw `csg_union` output from `9b3f502` for the standard brick body and first stud at (-12, -4). The overlap in millimetres is in the filename. Both studs have radius 2.4, 48 segments and an exposed height of 1.8 mm. The body and operand packing match `src/integration/standard-brick-fixture.ts` and the baseline WASM adapter. The payload precedes TypeScript cleanup.

Each file stores a little-endian u32 coordinate count and u32 index count, followed by little-endian f32 XYZ coordinates and u32 triangle indices. The 0.5 mm and 1 mm fixtures contain 2,200 and 2,204 raw triangles respectively.

`standard-brick-operands.bin` holds the sixteen raw operands of the standard brick graph from `standardBrickOperands()` in the order body, eight studs (`[-12, -4]` first, X-major then Y), cavity, then the three rings as outer/inner pairs at X = -8, 0, 8. It uses the packed layout of the `debug_csg_reduce` entry: a little-endian u32 operand count, coordinate count and index count, then that many f32 XYZ coordinates and u32 triangle indices, then `operand_count + 1` u32 triangle offsets delimiting each operand. Native tests unpack it with `reduction::unpack_operands` so the Rust cleanup and reduction can be compared with the WASM results on identical tessellation.
