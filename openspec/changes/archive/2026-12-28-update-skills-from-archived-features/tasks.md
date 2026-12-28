# Tasks

## 1. Archive coverage

- [x] 1.1 Inventory the archive entries from the December 25–28 audit window and record a skill destination, existing coverage, or an exclusion reason for each entry. Verify the inventory against Git history and check recent fixes for changes a model author would notice.

## 2. Modeling guides

- [x] 2.1 Update primitives for mirror, array patterns, local frames, and tessellation controls including maximum edge length. Check transform order and sampling settings against the public API and mapped Press guides.
- [x] 2.2 Update profiles for Bézier and spline curves, contour smoothing and simplification, polygon fillets and chamfers, text contours, planar faces with holes, and solid loft correspondence. Check that the guide distinguishes `loft()` from `loftSolid()` and verify the input types and example calls.
- [x] 2.3 Update mechanical for shelling and hollowing, solid fillets and chamfers, and fillet selection. Verify units, selectors, and geometry constraints against the relevant public interfaces and demos.

## 3. Mesh and project workflows

- [x] 3.1 Update validation and modeling guidance for normals, smoothing, sectioning, projection, thickening, subdivision, decimation, repair topology, and boolean closure diagnostics. Verify which steps inspect geometry and which modify it, and check the documented input preconditions and output types.
- [x] 3.2 Update parametric and export guidance for control parameters and any archive changes that affect preview, mesh repair, export, or validation. Verify model examples against public declarations and CLI examples against current help and a local smoke run where applicable.

## 4. Skill discovery and integration

- [x] 4.1 Adjust frontmatter, agent metadata, and cross-links where needed so the new workflows can be found from the main modeling skill and by topic. Verify link targets, skill names, metadata consistency, and each user-facing item in the archive inventory against the resulting guides. Run `git diff --check`.

## 5. Round-1 review fixes

- [x] 5.1 Export `withGlobals` from the public facade and cover it in `src/core/public.test.ts`; separate viewer generation controls (preview only) from CLI compile behavior in the primitives and parametric guides.
- [x] 5.2 Correct required `decimate()` target, zero/non-finite-normal vs non-finite-origin wording for `mirror`/`cutByPlane`, tessellation-dependent default fillet/chamfer edge selection, `creaseAngleDegrees` as threshold modifier (not a unioned criterion), and oversize fillet/chamfer reduction vs colliding-trim/post-validation errors.
- [x] 5.3 Remove SVG from export skill discovery wording (CLI compile to SVG fails for 3D meshes; body caveat retained) and align with agent metadata; document contour array patterns and their 2D boolean backend.
- [x] 5.4 Record the pre-existing non-skill tree changes (`openspec/config.yaml`, `press/**`) in `proposal.md` as out of scope for separate handling; re-run `scripts/test-skills.mjs` and `git diff --check`.

## 6. Round-2 review fixes

- [x] 6.1 Make `withGlobals` nested-safe in `src/core/globals.ts`: only the outermost scope acquires the serialization semaphore; nested scopes merge over the enclosing scope and restore on exit (including on throw), with generation-read collectors untouched. Regression tests in `src/core/globals.test.ts` (worker-style outer scope, two nesting levels, throw restore) and `src/core/public.test.ts` (nested sculpt-level scope resolves geometry at the inner grain and restores the outer grain). Documented nested merge/restore in the primitives and parametric guides.
- [x] 6.2 Correct the 30° default-selection boundary in the mechanical guide to strictly-below-30° exclusion (turns ≥30°, including exactly-30° 12-sided prism/cylinder seams, are selected).

## 7. Round-3 review fixes

- [x] 7.1 Replace the depth-counter reentrancy in `src/core/globals.ts` with true async-local nesting under Node (lazy `node:async_hooks` `AsyncLocalStorage`) plus an internal `withGlobalsRoot` path for the preview worker (root renders still serialize on the semaphore; only nested calls in the active scope merge/restore) so independent top-level scopes started while another is active queue correctly and restore in order. Added `src/core/globals.test.ts` regressions for a second top-level scope started while the first is active, per-scope generation-read attribution, and independent root scopes with nested public scopes; re-ran `src/core/globals.test.ts`, `src/core/public.test.ts`, `src/core/computed/preview-cache.test.ts`, `scripts/test-skills.mjs`, and a CLI compile of a nested-`withGlobals` sculpt probe.

## 8. Recovery round-2 review fixes

- [x] 8.1 Make active async-local scopes carry an active token with a parent link and per-parent child semaphore: concurrent nested siblings serialize under their shared parent (parent does not hold the child lock), and detached callbacks whose scope token is inactive re-enter as top-level and queue on `globalUsage`. Added regressions for concurrent sibling nested scopes and a detached continuation outliving its scope while an independent top-level scope is active.
- [x] 8.2 Tighten the browser fallback so public outer+nested calls do not deadlock, root scopes serialize, and nested scopes serialize through their parent; forced-fallback regressions cover root/public nesting and throw cleanup. Exported/used `withGlobalsRoot` in the Press demo boot/Demo runner (`press/scripts/build-demos.mjs`, `press/.vitepress/theme/components/Demo.vue`), and documented the root-scope browser caveat in the primitives and parametric skills. (Concurrent independent public scopes in non-root browser hosts remain a documented fallback limitation; see 9.1.)

## 9. Recovery round-3 review fixes

- [x] 9.1 Browser fallback now tracks root-scope depth/config for the full async duration and selects a parent scope node for nested calls, serializing nested siblings through the parent's child semaphore (root itself does not hold it). Forced-fallback regressions cover root-after-await nested public scopes, concurrent nested sibling serialization, and release/restoration after nested throws; skills and fallback comments state that non-root browser hosts cannot distinguish concurrent independent public scopes from nested ones and should serialize externally or use a root host.

## 10. Recovery round-4 review fixes

- [x] 10.1 Fix browser fallback parent selection so scopes entered after an await attach to the active top-level scope instead of the most recent nested scope, making delayed nested siblings serialize through the top-level child lock; keep synchronous nested chains attached to their executing callback scope. Added a forced-fallback delayed-sibling regression and narrowed the browser fallback guarantees in code comments and the primitives/parametric skills (deeper async nesting and independent public scopes during an active scope remain unsupported).
