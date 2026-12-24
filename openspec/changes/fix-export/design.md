# Design

## Context

See proposal.md for the failure and scope. src/io/jscadGen.ts calls serialize(geom3), while the installed serializers accept options followed by geometry and return chunks. src/io/jscad.d.ts incorrectly declares a one-argument serializer returning ArrayBuffer. The adapter also assigns the same plane to every triangle. src/io/index.ts registers six formats through that adapter. The browser offers STL and OBJ, wraps handler output in a Blob, and downloads it. The CLI has a separate serializer path that already passes options and joins binary chunks, so it requires compatibility checking rather than the browser adapter fix. Existing mesh-export tests cover indexed conversion only.

## Goals / Non-Goals

Keep FileHandler.write synchronous with its existing ArrayBuffer-or-string contract for existing handler consumers. Fix geometry construction and serialization at the shared boundary.

Exclude changes to import behavior, automatic repair, coordinate conventions, 2D projection, and unrelated hull construction. STL and OBJ are the acceptance formats. Other registrations receive the corrected invocation and chunk normalization without expanding their geometric capabilities.

## Decisions

### Correct invocation and declarations together

Define an accurate serializer type with an options argument, geometry arguments, and chunk-array return. Update local serializer declarations to reflect installed package behavior, checking registrations for compatibility. Pass explicit binary output options for STL and appropriate defaults for other formats. Keeping the incorrect declarations with a cast would conceal future regressions.

### Normalize chunks inside the adapter

Join text chunks without separators. Concatenate binary ArrayBuffer or ArrayBufferView chunks into a single ArrayBuffer, respecting each view's byteOffset and byteLength. Keep types narrow enough to reject unsupported or mixed chunk forms explicitly instead of silently coercing them. This preserves the established handler contract and centralizes assembly for handler consumers. Passing chunk arrays through the handler would violate its declared contract.

### Use valid geometry constructors

Convert indexed or explicit triangles preserving source coordinates and winding (superseded by `unify-export-orientation`, which removed the earlier browser-only Y/Z swap and winding reversal so browser export matches the CLI exporter). Construct polygons with JSCAD poly3.create and geometry with geom3.create so triangle planes are calculated from vertices. Preserve all valid triangles and do not introduce mesh repair. Placeholder planes could otherwise make serializer generalization alter geometry incorrectly.

### Verify serialized files

Add focused adapter tests for chunk joining, binary view slices, call arguments, and both mesh representations. Add real STL and OBJ serializer tests using a cube and an asymmetric translated closed solid. Decode binary STL records and parse OBJ vertices and indices to check triangle geometry and signed volume independently of the importer, whose coordinate conversion is outside scope. A browser regression should capture and parse the actual download. Test a stable fixture rather than relying on the editable rod example.

## Risks / Trade-offs

- Serializer generalization can change triangle ordering. Compare geometry within precision rather than raw ordering.
- Other registered formats have different geometry support. Smoke-test compatible 3D serializers and retain existing format availability without inventing projection behavior.
- Binary views can reference larger buffers. Explicit byte-range tests prevent unrelated bytes from entering output.

## Migration Plan

Land adapter corrections, declarations, tests, and a short export note in src/io/README.md together. Validate the library type check, targeted tests, and a browser download. There is no public API migration or new dependency. Reverting the adapter and declarations together restores the previous behavior if rollback is required.
