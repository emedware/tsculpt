# Changelog

## 0.1.0

- Generate parametric meshes with TypeScript primitives, contours, extrusions and solid operations.
- Preview sculpt files in the local dev viewer and export meshes with the CLI.
- Start a project with `tsculpt init` and install the eight bundled agent skills with `tsculpt skills install`.
- Includes the WASM backends and supports Node.js 22.12 or later.
- Known limitation: ts-csg subtraction can leave open seams. Check exported meshes before printing.
