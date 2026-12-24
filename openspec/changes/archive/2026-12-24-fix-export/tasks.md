# Tasks

## 1. Serializer boundary

- [x] 1.1 Correct the serializer declarations and adapter signature to accept options followed by geometry and return typed chunks. Pass explicit binary STL options and verify registered serializer calls with focused tests and the project TypeScript check.
- [x] 1.2 Normalize text and binary chunks to the existing FileHandler output contract. Verify exact concatenation, multiple chunks, and ArrayBufferView byte offsets and lengths with unit tests.
- [x] 1.3 Replace placeholder planes with JSCAD polygon and geometry constructors, preserving source coordinates and winding (the earlier browser-only Y/Z swap and winding reversal were removed by `unify-export-orientation`). Verify equivalent indexed and explicit meshes produce matching decoded triangles and document the output contract in src/io/README.md.

## 2. File correctness

- [x] 2.1 Add real STL export regressions for a cube and asymmetric translated closed solid. Verify binary header length, triangle count, record length, decoded geometry, and positive signed volume with targeted Vitest tests.
- [x] 2.2 Add real OBJ export regressions for both input representations. Verify complete text, valid face references, decoded dimensions, and winding with targeted Vitest tests. Smoke-test other compatible 3D serializer registrations to detect shared-adapter regressions.

## 3. Browser and consumer integration

- [x] 3.1 Add a browser download regression using a stable sculpt fixture for STL and OBJ. Verify extension, successful parsing, current mesh geometry, and absence of unhandled export errors with Playwright.
- [x] 3.2 Run the affected tests and project TypeScript check, then confirm the separate CLI serializer path still compiles and exports its existing fixture successfully without unnecessary implementation changes.
