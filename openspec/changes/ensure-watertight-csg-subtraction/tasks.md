## 1. Backend topology

- [ ] 1.1 Add a native subtraction fixture for the box and centered cylinder and compare native and WASM edge diagnostics to isolate the defect.
- [ ] 1.2 Correct the originating stage and verify zero bad edges, zero degenerate triangles and a preserved open bore with the fixture and the Rust workspace suite.

## 2. Packaged export

- [ ] 2.1 Enforce the STL topology checks alongside extent, volume and backend attribution in `npm run test:cli-packaged`.
- [ ] 2.2 Verify that the rebuilt WASM passes `npm run test:integration` and that the packaged test passes without fallback.
