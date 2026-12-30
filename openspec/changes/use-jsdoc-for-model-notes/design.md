# Design

## Context

The Vite TypeScript transform in `src/vite/paramMetadata.ts` already extracts source metadata for sculpt files. The Press demo build uses the same transform before transpilation. The worker currently transports runtime notes via workspace metadata, mesh packs, and thrown errors, and computed results capture notes for replay.

## Goals / Non-Goals

Provide source documentation for the selected export independently of the render. Runtime interpolation and documentation gathered from executed helpers are outside the static JSDoc model.

## Decisions

- Extract file-wide blocks from leading comment trivia before an initial import. The import gives an unambiguous boundary. A JSDoc block attached to the first model in an import-free file belongs to that model. Recognize descriptions while leaving structured tags such as `@param` available to TypeScript. Preserve Markdown line breaks and indentation.
- Index descriptions by the viewer's export names. Use the existing export discovery and resolve local declaration relationships for named, default, aliased, and constant exports. Use JSDoc on an export site when present and fall back to the documented local declaration it exposes. Scope file-wide notes to the selected sculpt source.
- Emit documentation through sculpt metadata even for parameterless exports. Expose file-wide and per-export blocks through workspace metadata and pass the selected blocks to the existing Notes accordion. Use existing source reload and selection handling. This avoids dependence on mesh packs, failed-render payloads, and cached computations.
- Remove the public runtime tag and its capture, replay, and transport code. Keep the existing Markdown renderer and deduplication semantics. Keep diagnostics ownership and Status behavior intact.

## Risks / Trade-offs

- TypeScript can associate leading trivia differently across declarations. Cover import headers and export variants with parser tests, and exercise the shared Press transform so documentation survives comment stripping.
- Metadata must reach the viewer while geometry is pending or fails. Verify those cases separately from hot reload and entry switching.

## Migration Plan

Move module-level calls to leading JSDoc before the imports. Move model notes to their exports and express interpolated expectations as prose with the applicable parameter thresholds. Move helper documentation to the relevant exported model when it is needed in the viewer. Update repo examples and author guidance in the same change.
