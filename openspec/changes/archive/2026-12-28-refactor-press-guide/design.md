# Design

## Context

The VitePress sidebar uses the first page of each spec-map entry. The docs checker also resolves each page to one capability when validating demo associations. The current content mixes acceptance criteria, user guidance and implementation detail. The Guide has to change both its reading order and the relationships between pages, capabilities and examples.

## Goals / Non-Goals

**Goals**

- Give each user-facing topic a canonical home with enough information to use it.
- Reuse the repository's existing feature sculpts and press demo checks.
- Keep existing entry links usable across both locales.

**Non-Goals**

- Geometry or CLI changes, a new preview runtime, or a live deployment.

## Decisions

### Guide structure

Use one ordered Guide sidebar with localized labels and corresponding URLs. Keep a compact explanation of mesh-native geometry near the quickstart. Put DSL syntax, configuration keys and CLI options in reference material linked from the relevant tasks. Use Internals as the final Guide section for backend selection, computation and caching, CLI evaluation, preview architecture and contributor performance material.

| Guide section | Material to consolidate |
| --- | --- |
| Start here | Complete parametric model, viewer controls and first CLI export |
| Profiles and faces | Curves, text, contour offset and cleanup, planar faces with holes |
| Solids | Extrusion, booleans and intersection, hulls, lofts, shells and edge treatments |
| Placement and repetition | Axis rotation, local frames, mirrors and arrays |
| Mesh inspection and editing | Sections, projection, thickening, normals, repair, validation, smoothing, subdivision and decimation |
| Tuning and export | Tessellation, config, viewer and CLI parameters, export formats and orientation |
| Internals | Backend selection and fallback, computed runtime, module loading, preview pipeline and benchmarks |

Extract reusable explanations from the current geometry-model and operation pages. Keep source links near the material they substantiate. Surface practical diagnostics and limits where the reader encounters them. Keep historical evaluation records with their originating OpenSpec changes.

### Examples on operation pages

Inventory the public features taught by the Guide and identify an example for each nontrivial operation. Treat basic primitive construction as the exemption. Cover workflows such as modeling, inspecting, editing, tuning and exporting when they require choices beyond drawing a basic primitive. A single example can cover multiple operations when each operation's role and result are explained.

Start from `example/features`. Use `squareToCircle` for correspondence and seam placement, `reducer` for hole IDs, `projection` for footprint-to-plate, `frames` for placement, `repair` for topology repair and `mesh-resolution` for reducing triangles while preserving a rim. Use short runnable snippets for straightforward operations and fill coverage gaps with focused examples. Link repository-backed examples to the actual sculpt and named export and label any excerpt. For interactive examples, keep using a press-owned sculpt as the displayed and executed source.

### Traceability and migration

Keep `spec-map.json` for coverage. Build a set of mapped capabilities for each page when checking links and demos. Check each declared demo placement against the relevant mapped capability. Grouped navigation is maintained independently so a shared page appears in the appropriate section once.

Retain stable routes where useful. Record old-to-new routes for both locales and emit static redirects as part of the site build. Keep redirect routes out of navigation and search. Update repository references, package entries, OpenSpec guidance and documentation tests that depend on old paths.

## Risks / Trade-offs

- A code sample can diverge from its runnable source. Reuse an existing sculpt or execute the published snippet and verify the described result.
- Redirect pages can crowd search or point through several hops. Check that they resolve directly to real content and keep the sitemap on canonical routes.
- Structural parity can hide missing translated content. Review equivalent topic and example coverage in both locales and apply the existing pending-translation rule where needed.

## Migration Plan

Record the current route inventory and map each route to retained content or a replacement. Land the new content, navigation, map, redirects and check changes together. Verify the built site before publication. If the migration needs to be reverted, revert these assets together so links and checks agree with the restored content.
