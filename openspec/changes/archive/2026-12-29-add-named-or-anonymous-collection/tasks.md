# Tasks

## 1. Collection contract

- [x] 1.1 Export both readonly types through the public barrels. Compile positive and negative fixtures for anonymous arrays, required array IDs and forbidden inline record IDs.
- [x] 1.2 Implement shared normalization and run focused tests for frozen inputs, inherited properties, malformed values, empty collections, empty keys and conflicting IDs.
- [x] 1.3 Map named-collections in press/spec-map.json to the three operation guides. Document key rules and union narrowing in English and update zh-Hans or mark translationPending. Verify with npm --prefix press run check:docs.

## 2. Loft holes

- [x] 2.1 Update solid-loft.ts and both dependency passes in public.ts. Run solid-loft.test.ts with mixed sections, reordered keys, missing and duplicate IDs, computed collections, entries and changing loop fields.
- [x] 2.2 Update press/docs/solid-loft.md and the modeling and profiles skill examples where relevant. Check snippets against the mixed-section test and verify the translated page or pending marker.

## 3. Mating features

- [x] 3.1 Normalize feature records in manufacturing.ts. Run mating-fits.test.ts and mating-fits.integration.test.ts for array parity, measured gaps and collapse diagnostics containing the key.
- [x] 3.2 Update press/docs/mating-fits.md and the mechanical skill. Verify the keyed footprint example against the survival test and check the translation or pending marker.

## 4. Fillet stations

- [x] 4.1 Widen station options and normalize before length checks in solid-fillet-chamfer.ts. Exercise both aliases through types/mesh.ts. Run variable-fillets.test.ts covering reversed distances, conflict IDs, empty records, computed calls and positional arrays.
- [x] 4.2 Document both forms in press/docs/variable-fillets.md and relevant parametric and modeling guides. Verify examples against the station tests and check the translation or pending marker. Retain existing array demos as compatibility examples and run npm --prefix press run check:demos.

## 5. Integration checks

- [x] 5.1 Run npm run test:smoke locally during implementation and review fixes, rerunning targeted suites for each affected area.
- [x] 5.2 Run npm --prefix press run check:docs and openspec validate add-named-or-anonymous-collection --strict. Resolve any mapping or specification errors.
