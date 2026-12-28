# Quickstart

A complete first model: install tsculpt, write a parametric sculpt, preview it, change a parameter, and export the same model. Allow about ten minutes; no prior tsculpt experience is assumed.

## 1. Install and scaffold

Use Node.js 22.12 or later. Run these commands in a project with a `package.json`. In an empty directory, run `npm init -y` first. tsculpt supports TypeScript projects with `moduleResolution: "bundler"` or `"NodeNext"`.

```bash
npm install tsculpt
npx tsculpt init
npm run dev
```

`init` scaffolds a project whose `dev` script runs the tsculpt viewer, so `npm run dev` starts it. When your project has no `dev` script — or its `dev` script runs something else — start the viewer directly with `npx tsculpt dev`. Open the printed URL — the default port is 5573 — and pick a model from `src/**/*.sculpt.ts`. The npm package includes the WASM backends, so no extra native setup is needed.

## 2. Write a parametric washer

Save this as `src/parts/washer.sculpt.ts`. Two circles define a flat profile, subtraction cuts the bore, and extrusion gives the washer thickness. The literal property name `'Bore diameter'` supplies both the viewer label and the CLI parameter key.

```ts
import { type Decimal, circle, contour, linearExtrude } from 'tsculpt'

export default function washer({
  'Bore diameter': bore = 8 as Decimal<2, 16>,
} = {}) {
  const profile = contour`${circle({ radius: 15, segments: 48 })} - ${circle({ radius: bore / 2, segments: 48 })}`
  return linearExtrude(profile, { height: 4, center: true })
}
```

## 3. Preview and change a parameter

Open **parts → washer** in the dev viewer. Drag **Bore diameter** (or type a new value): the preview recomputes and the bore opening widens or narrows while the outer rim stays fixed. Because the profile is sampled once at construction (see below), raising the segment counts above makes the rim rounder at the cost of more triangles.

## 4. Export the same model

Choose **Export → Export STL** in the viewer to download the displayed model, or export a specific parameter value from the command line:

```bash
npx tsculpt compile src/parts/washer.sculpt.ts --params '{"Bore diameter":8}' -o washer.stl
```

`compile` defaults to STL; use `-f obj` to write OBJ instead. See [Export formats and orientation](./mesh-export.md) and the [DSL reference](./dsl.md).

## Mesh-native geometry, in one paragraph

tsculpt is **tessellation-first**: curves and curved primitives are sampled into vertices when they are constructed, and every later operation — booleans, extrusion, repair, export — works on those vertices. Precision is therefore fixed before operations run and results inherit the approximation of their operands; there is no analytic curve kept for later refinement. The detailed model is in [geometry representation](./geometry-representation.md), and the final [Internals](./algorithm-selection.md) section explains backend selection and caching.

## Configuration

A `tsculpt.config.json` in the project root can set `defaultExport`, `defaultFormat`, `outputDir`, `sculptDir`, `port`, `host` and `defaultParams`. Discovery and precedence are specified by [configuration loading](./configuration-loading.md).

## Agent skills

From the project where you installed tsculpt, `npx tsculpt skills install` copies the bundled skills to `.agents/skills/`. Start with the modeling skill in the repository's `skills/` directory.
