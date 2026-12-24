# Proposal

## Why

Exporting the rod hub to STL fails because the shared JSCAD adapter passes geometry as serializer options. Its types also hide the serializer's chunked output, so fixing the call alone would still leave downloads incorrectly assembled.

## What Changes

- Pass options and geometry in the correct positions to the registered serializers.
- Return complete binary or text file contents from serializer chunks.
- Construct valid polygon geometry with calculated planes while preserving source coordinates and winding (the earlier browser-only Y/Z swap and winding reversal were removed by `unify-export-orientation`).
- Correct serializer declarations and cover STL and OBJ exports through the shared handler and browser download path.

## Capabilities

### New Capabilities

- `mesh-export` defines valid mesh serialization and downloadable file contents.

### Modified Capabilities

None.

## Impact

Affects src/io/jscadGen.ts, src/io/jscad.d.ts, handler registrations, and export regression tests. The shared correction benefits browser exports and registered compatible formats. The CLI has its own serializer path and already passes options separately. Acceptance focuses on the browser's STL and OBJ options. Adding 2D projection for SVG, redesigning import, changing coordinate conventions, and the convex hull fix are outside scope. No new dependency is expected.
