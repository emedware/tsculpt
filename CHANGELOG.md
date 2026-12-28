# Changelog

## Unreleased

- Shared parameter labels now use one value per sculpt file across exports and nested groups. Managed evaluation stops when declarations of the same label disagree. Use matching declarations for a shared control or rename independent controls and update any saved overrides.
- Parameter metadata extraction no longer evaluates arbitrary expressions when resolving defaults and bounds. Literals, top-level `const` references, arithmetic on resolved values, and standard numeric constants (`Math.PI`, `Math.E`, and the other `Math` constants, `Infinity`, `Number.POSITIVE_INFINITY`/`NEGATIVE_INFINITY`) still resolve; any other expression is left unresolved, stays executable only in its original function, and its control is hidden in the viewer. Previously resolvable expressions beyond those (e.g. arbitrary global or call expressions) no longer become managed controls.

## 0.1.1

- Expanded modeling with Bézier and spline curves, text contours, planar faces with holes, local coordinate frames, mirroring, and array patterns.
- Added solid lofting, hollowing, and edge fillets and chamfers. Loft sections support explicit correspondence, and edge finishing supports selective application.
- Added controls for tessellation and mesh editing, including sectioning, smoothing, projection, thickening, subdivision, and decimation.
- Improved boolean cut closure, mesh repair, and printability reporting. Added AMF and X3D to the viewer's export menu.
- Improved the preview pipeline with caching across parameter changes, a reference grid, and an updated viewer.
- Published a documentation site with interactive examples and refreshed the bundled modeling and validation skills.

## 0.1.0

- Generate parametric meshes with TypeScript primitives, contours, extrusions and solid operations.
- Preview sculpt files in the local dev viewer and export meshes with the CLI.
- Start a project with `tsculpt init` and install the eight bundled agent skills with `tsculpt skills install`.
- Includes the WASM backends and supports Node.js 22.12 or later.
- The box-minus-cylinder through-hole subtraction exports a closed, consistently oriented mesh (enforced by the packaged CLI regression). General mesh repair is not yet implemented; check exported meshes before printing.
