# Proposal

## Why

The hub diagnostic reached repair and failed when the CLI attempted to invoke Earcut. A supported planar-cap case should work through the installed command.

## What Changes

- Restore planar hole repair in the packaged CLI.
- Assert valid closed STL output and run existing packaged CLI and mesh repair tests.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- cli-geometry-compilation gains requirements for packaged planar mesh repair.

## Impact

Confirm CommonJS/ESM interop at the external Earcut boundary in build-cli.js and normalize the import or bundle the dependency consistently with supported Node versions.
