# Design

## Context

The Vite TypeScript transform in `src/vite/paramMetadata.ts` already extracts source metadata for sculpt files. The Press demo build uses the same transform before transpilation. The worker currently transports runtime notes via workspace metadata, mesh packs, and thrown errors, and computed results capture notes for replay. The CLI compiler currently prints all collected diagnostics and rejects errors before writing geometry.

## Goals / Non-Goals

Provide source documentation for the selected export independently of the render. JSDoc supplies static descriptions. Runtime interpolation belongs to diagnostics, which remain available during model execution.

## Decisions

- Extract file-wide blocks from leading comment trivia before an initial import. The import gives an unambiguous boundary. A JSDoc block attached to the first model in an import-free file belongs to that model. Recognize descriptions while leaving structured tags such as `@param` available to TypeScript. Preserve Markdown line breaks and indentation.
- Index descriptions by the viewer's export names. Use the existing export discovery and resolve local declaration relationships for named, default, aliased, and constant exports. Use JSDoc on an export site when present and fall back to the documented local declaration it exposes. Scope file-wide notes to the selected sculpt source.
- Emit documentation through sculpt metadata even for parameterless exports. Expose file-wide and per-export blocks through workspace metadata and pass the selected blocks to the existing Notes accordion. Use existing source reload and selection handling. This avoids dependence on mesh packs, failed-render payloads, and cached computations.
- Remove the public runtime tag and its capture, replay, and transport code. Keep the existing Markdown renderer and deduplication semantics. Keep Notes independently collapsible and omit JSDoc from CLI reporting.
- Route the direct diagnostic tags through the existing severity collector. Use the same functions on the falsy assertion result and shared no-op tags on the truthy result. JavaScript still evaluates interpolation expressions before calling a no-op tag. Preserve structured reporting for built-in checks, including per-call modes.
- Check errors on the actual export result before creating a viewer download or writing CLI output. Check reused meshes and rerenders for preset and final-grain exports. Keep diagnostics visible in Status even when errors block export.
- Expose the CLI threshold as `--verbose <info|warn|error>` on geometry-producing commands and default to `warn`. Apply it to both successful and failed evaluations at the reporting boundary, keeping the complete finding list for export enforcement and leaving ordinary CLI errors visible.

## Risks / Trade-offs

- TypeScript can associate leading trivia differently across declarations. Cover import headers and export variants with parser tests, and exercise the shared Press transform so documentation survives comment stripping.
- Metadata must reach the viewer while geometry is pending or fails. Verify those cases separately from hot reload and entry switching.

## Migration Plan

Move module-level calls to leading JSDoc before the imports. Move model notes to their exports and express interpolated expectations as prose with the applicable parameter thresholds. Move helper documentation to the relevant exported model when it is needed in the viewer. Update repo examples and author guidance in the same change.

Migrate legacy diagnostic calls to direct tags or conditional tags. For example, `warn(Width >= 15, message)` becomes:

```ts
assert(Width >= 15).warn`Width ${Width} mm is below the 15 mm recommended value`
```
