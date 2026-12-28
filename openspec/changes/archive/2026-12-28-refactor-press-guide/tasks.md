# Tasks

## 1. Guide architecture and migration

- [x] 1.1 Inventory existing routes in both locales and record each canonical destination, covering retained, merged, renamed and retired pages. Review the inventory for missing capability mappings and route destinations.
- [x] 1.2 Implement localized, task-ordered navigation independent of the spec map. Verify both Guide sidebars start with the quickstart and end with Internals.
- [x] 1.3 Implement static redirects for replaced routes and update incoming links, package entries, OpenSpec guidance and documentation tests that reference moved pages. Verify both locales resolve old URLs to their canonical replacements and add checker cases for invalid destinations and cycles.
- [x] 1.4 Update spec and demo mapping checks to handle multiple capabilities per page. Extend checker coverage for a demo on a multiply mapped page, for order independence and for an unrelated demo association that must fail.

## 2. Rewrite the Guide

- [x] 2.1 Write a complete quickstart and short mesh-native geometry explanation. Follow the published steps from project setup through viewing, changing a parameter and exporting the same model.
- [x] 2.2 Rewrite profiles, faces, solids, placement and repetition as categorized how-tos. Run each published example and verify the described result, including a square-to-circle example on the page teaching `loftSolid`.
- [x] 2.3 Rewrite mesh inspection and editing, tessellation and export how-tos. Verify the projection-to-plate, repair and mesh resolution examples expose the expected geometry or diagnostics.
- [x] 2.4 Consolidate DSL, CLI and settings lookup material and move implementation explanations to the final Internals section. Verify readers can find applicable options, defaults and errors from the related how-tos.
- [x] 2.5 Check every taught public operation beyond basic primitive construction against its on-page example. Fill gaps with focused runnable examples and verify any new or changed embedded demo through the existing demo checks.
- [x] 2.6 Align Simplified Chinese pages, localized navigation and example placement with the English structure. Run the existing parity and translation reporting checks and review both locale trees for equivalent example coverage.

## 3. Integrated site verification

- [x] 3.1 Run the existing press CI sequence for demo generation, type checking, docs and checker tests, demo validation, static build, npm package dry run and browser tests. Verify the built quickstart, loft example, final Internals section and representative migrated routes in both locales.
