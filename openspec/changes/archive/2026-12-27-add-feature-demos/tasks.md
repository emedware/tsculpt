# Tasks

## 1. Four independent examples

- [x] 1.1 Add example/features/fillet-chamfer.sculpt.ts with sharp, beveled and rounded comparisons and a narrow prism. Test zero size, an oversized request against the clamped reference and increased arc sampling.
- [x] 1.2 Add example/features/shell.sculpt.ts with complete and cutaway exports. Check outer bounds and section widths at both wall limits.
- [x] 1.3 Add example/features/loft.sculpt.ts with three equal-count sections, taper and tilt. Check two open loops versus zero, plus volume 400 for a 10 by 10 straight profile lofted 4 units.
- [x] 1.4 Package the local LiberationSansNarrow subset and its OFL notice with the example. Add example/features/text.sculpt.ts and check three counters in BO, alignment offsets, size and extrusion depth offline.

## 2. Verification and discovery

- [x] 2.1 Parameterize integration tests over all default and named exports and safe slider endpoints. Compile with the packaged CLI and compare measured geometry to the assertions above.
- [x] 2.2 Add viewer tests for discovery, export switching and a visible edit per file. Confirm text needs no network and the intentionally open loft renders.
- [x] 2.3 Run type checks, integration and focused browser tests. Document exact compile commands and link the working files from openspec/demos.md.
