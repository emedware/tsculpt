# Standard brick baseline

The isolated stage measurements used the geometry sources at `9b3f502`, the local WASM build, Vitest's real backends, and Node v26.13.1 on Linux x86_64 with an Intel Core i9-12900. Each stage was sampled once while other diagnostic runs were active. Stage wall times include public computation and exclude the subsequent mesh analysis. They describe this diagnostic run and are unsuitable for cold or warm performance comparisons.

| Stage | Cleaned triangles | Wall time (ms) | Analysis |
| --- | ---: | ---: | --- |
| Single stud, 0.5 mm overlap | 2,182 | 178 | Printable |
| Single stud, 1 mm overlap | 2,196 | 107 | Printable |
| Sequential stud 1 | 2,182 | 80 | Printable |
| Sequential stud 2 | 7,464 | 274 | Printable |
| Sequential stud 3 | 20,580 | 784 | Printable |
| Sequential stud 4 | 37,430 | 1,805 | Printable |
| Sequential stud 5 | 58,924 | 2,414 | Printable |
| Sequential stud 6 | 85,812 | 4,046 | Printable |
| Sequential stud 7 | 116,936 | 6,952 | Printable |
| Sequential stud 8 | 148,524 | 10,410 | Printable |
| Batched studs | 148,352 | 12,620 | Printable |
| Cavity subtraction | 149,330 | 8,062 | Printable |
| Left ring subtraction | 2,990 | 311 | Printable |
| Center ring subtraction | 2,990 | 238 | Printable |
| Right ring subtraction | 1,000 | 52 | Printable |

The raw eight-step stud fold returned 2,200, 8,042, 21,455, 38,718, 61,362, 89,829, 125,330 and 160,652 triangles. The raw ring union receives the cleaned cavity and rings. Time includes the kernel call and reading each returned buffer once.

| Final union step | Raw triangles | Wall time (ms) | Input bytes | Output bytes |
| --- | ---: | ---: | ---: | ---: |
| Left ring | 164,594 | 1,271 | 2,741,784 | 2,964,444 |
| Center ring | 198,377 | 852 | 3,018,264 | 3,573,168 |
| Right ring | 237,206 | 1,137 | 3,603,108 | 4,274,652 |

The full CLI run was stopped at 6 minutes 41 seconds while still in final TypeScript cleanup. The benchmark subprocess was stopped after 7 minutes 22 seconds with no merged report. The change owner approved recording these timeouts and proceeding with Rust implementation. The debugger confirmed the same 237,206 raw triangles. The sampled duplicate-face repair repeatedly rebuilt edge counts on a candidate of roughly 218,000 triangles. This diagnostic CLI run yielded no end-to-end timing or final STL measurement at the time of this record.

The historical log records 250,766 pre-cleanup triangles and 8.35 seconds. The accompanying historical binary STL header contains 240,964 triangles. The interrupted experiment separately reported 662 cleaned triangles at 1 mm overlap and 2,182 at 0.5 mm overlap.

## Independent polygonal reference

For a radius `r`, the regular 48-gon area is `24 r² sin(2π/48)` and the perimeter is `96 r sin(π/48)`. Subtract the 29.4 × 13.4 × 8.6 mm cavity from the body volume, then add eight 1.8 mm polygonal stud prisms and three 6 mm polygonal annuli. This gives 2,036.802151 mm³. For area, add the cavity walls, stud walls and both ring walls to the rectangular body's area. The cavity ceiling replaces its equal opening at the base, and the exposed stud tops and ring bottoms replace their equal contact areas. The result is 3,480.546316 mm². Expected bounds are `[-15.9, -7.9, 0]` to `[15.9, 7.9, 11.4]` mm.

## Rust single-stud simplification

| Overlap | Body | Exposed wall | Cap | Total |
| --- | ---: | ---: | ---: | ---: |
| 0.5 mm | 65 | 99 | 46 | 210 |
| 1 mm | 65 | 99 | 46 | 210 |
| Ideal | 62 | 96 | 46 | 204 |

Native tests verify all 48 facets and check area, signed volume, bounds, and topology against each raw input. Both WASM results export 210 triangles through the CLI serializer with no exact-coordinate STL edge or degeneracy defects.

After the task 3.2/3.3 fixes (BSP depth cap, guarded repair stages, coplanar patch tolerance) both frozen stud inputs reach the ideal 62 body / 96 wall / 46 cap = 204 triangles. `debug_csg_cleanup` and the native coplanar test report the same split, with volume 4855.9038 mm3 and area 1945.9236 mm2 (differences from the earlier 210-triangle result are f32 rounding in the last digits). On the identical raw fixtures the TypeScript `cleanupBooleanMesh` leaves 2,182 (0.5 mm) and 2,196 (1 mm) faces; both implementations produce printable, watertight solids matching the same analytic volume, area and bounds (differential test in `standard-brick-fixture.integration.test.ts`).
