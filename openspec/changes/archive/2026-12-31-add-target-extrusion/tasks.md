# Tasks

## 1. Plane reference and API

- [x] 1.1 Inventory prototype callers and preserve a recoverable snapshot before replacement. Identify the ordinary extrusion helpers and persistent-selection resolution path to reuse.
- [x] 1.2 Narrow the concrete and computed entry points and aliases to one world-Z height or one selected planar face. Add type and runtime tests for missing, conflicting, multiple and unsupported references.
- [x] 1.3 Resolve the current selected face to a plane. Test coplanar triangulations, opposite winding, nonplanar and degenerate selections, and a lost selection after recomputation.

## 2. Analytic extrusion

- [x] 2.1 Implement the normalized ray-plane formula and signed axial offset. Test the spec's absolute-height, inclined, overhanging and positive-offset examples against analytic heights and volumes.
- [x] 2.2 Reuse ordinary extrusion topology. Verify concave profiles, a through-hole and separate components with incidence, winding, nondegenerate faces and volume checks. Cover rotated, scaled midpoint subdivisions on outer and hole rings and consecutive omissions across a ring seam.
- [x] 2.3 Reject invalid frames, zero or parallel directions, intersections behind or crossing the base and offset collapse at any vertex. Assert a diagnostic and no solid for each case.
- [x] 2.4 Exercise the computed workflow through the public API. Move and tilt the selected face, vary the offset and verify the 2 mm setback, recomputation and stale-output handling.
- [x] 2.5 Remove the prototype's mesh search, coverage and subdivision paths, obsolete public options and reports, and generalized fixtures. Check references and run targeted tests plus type checks after removal.

## 3. Delivery and acceptance

- [x] 3.1 Update the runnable example, Press demo, feature index and browser expectations to demonstrate a moving inclined reference with signed clearance. Run the targeted demo integration and browser checks.
- [x] 3.2 Update the Press API page, translation status, capability map and OpenSpec backlog. Explain infinite supporting planes and the supported failure cases. Verify examples and run `npm --prefix press run check:docs`. Repository skills need no changes because the development workflow is unchanged.
- [x] 3.3 Adapt the paired direct and public benchmark fixtures to the same planar reference. Verify equal dimensions, volume, winding and connectivity before timing, then reconcile the benchmark page.
- [x] 3.4 Run targeted unit and integration tests and `npm run test:smoke` during implementation and review. Record final results for those checks, `npm run check:type`, Press docs checks and `openspec validate add-target-extrusion --strict`. Reserve the full CI tier for GitHub Actions.

Acceptance covers the scenarios in the [planar extrusion spec](specs/target-extrusion/spec.md). The former arbitrary-surface matrix is retired.
