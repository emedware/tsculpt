---
layout: home
title: tsculpt
hero:
  name: tsculpt
  text: TypeScript 3D mesh generation
  tagline: Tessellation-first modeling with a dev viewer and CLI for .sculpt.ts files. Work through the task-ordered guide below — from a first parametric model to mesh editing and export — with runnable examples on the pages that teach them.
  actions:
    - theme: brand
      text: Getting started
      link: /docs/quickstart
    - theme: alt
      text: Geometry model
      link: /docs/geometry-model
features:
  - title: Parametric sculpt files
    details: A .sculpt.ts file exports a function returning a mesh; labeled Decimal and Integer parameters drive the dev viewer, the CLI and the demos on this site.
  - title: Mesh-native geometry
    details: Curves and curved primitives are sampled into vertices at construction; every operation consumes those vertices. Precision is fixed up front through generation controls.
  - title: CLI and dev server
    details: Compile sculpts to STL, OBJ, AMF, DXF or X3D, or preview them interactively with tsculpt dev.
---

Browse the guide by modeling task in the sidebar, ending with Internals. Traceability from a page back to the OpenSpec capability it covers is recorded in the capability map (`press/spec-map.json`) in the repository.
