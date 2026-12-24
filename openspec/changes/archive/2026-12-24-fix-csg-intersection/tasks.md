# Tasks

## 1. Scoped implementation and regressions

- [x] 1.1 Cover the coplanar overlap in native tests. Verify the slab bounds, positive signed volume of four, and opposite winding on every shared edge.
- [x] 1.2 Fix face ownership and edge subdivision. Cover empty operands, face-only contact, partial-face contact during subtraction, and intersection with a disconnected operand in both orders. Verify the existing subtraction regressions and tighten the TypeScript boolean fixtures.
- [x] 1.3 Document the observed box geometry and empty-operand behavior in the README.

## 2. Integration

- [x] 2.1 Verify the implementation with the ts-csg native suite (25 tests), a rebuilt ts-csg WASM backend and the integration suite (27 tests), the project type check, and strict OpenSpec validation.
