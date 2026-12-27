# Design

## Context

The hub diagnostic reached repair and failed when the CLI attempted to invoke Earcut. A supported planar-cap case should work through the installed command.

The observed error was `import_earcut.default is not a function` in the local bundled CLI. The installed-package fixture will establish whether the same behavior reproduces after packaging.

## Goals / Non-Goals

**Goals**

- Restore planar hole repair in the packaged CLI.

**Non-Goals**

- Changes to unrelated sculpt operations or file formats.

## Decisions

Confirm CommonJS/ESM interop at the external Earcut boundary in build-cli.js and normalize the import or bundle the dependency consistently with supported Node versions. Check repaired geometry through the sculpt API and CLI export shape independently so the fixture exposes either failure.

Extend `scripts/test-cli-packaged.mjs` to cover this path and verify it through `npm run test:cli-packaged`.

## Risks / Trade-offs

A packaged import change can break other uses of Earcut. Run both the repair fixture and existing packaged geometry cases.
