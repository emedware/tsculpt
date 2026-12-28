# Tasks

## 1. Reader-facing documentation

- [x] 1.1 Rewrite copied requirements and scenarios throughout both locales as explanations, instructions and troubleshooting guidance. Review residual requirement and scenario markers and verify that the rewrites retain documented defaults, limits and failure conditions.
- [x] 1.2 Remove boilerplate spec links and update checker rules, contributor instructions and OpenSpec apply guidance. Verify that a mapped page without a visible spec link passes and that unmapped capabilities and missing pages still fail.

## 2. Viewport interaction

- [x] 2.1 Add viewport activation, keyboard and explicit exit, and camera-change rendering through the existing controls. Test orbit, pan and zoom in a built demo, including retention of the camera view across a parameter change.
- [x] 2.2 Verify wheel and touch scrolling while inactive, active wheel zoom without page scroll, and scroll recovery after Escape, explicit exit and focus loss. Cover these paths with the existing press browser suite and verify that unmount releases the controls.

## 3. Typed parameter controls

- [x] 3.1 Audit demo metadata for type, inclusive range and default consistency. Update prepublication checks and verify that an invalid declaration fails with its demo and parameter names.
- [x] 3.2 Implement valid numeric updates in embedded controls. Use the Bézier Segments slider to verify pointer and keyboard steps produce only whole numbers and render successfully. Verify fractional decimals and that invalid field edits preserve the last valid render.
- [x] 3.3 Exercise the main viewer through its slider and number field. Fix equivalent invalid-value paths and verify the integer and decimal rules alongside existing live preview and commit tests.

## 4. Readable example sources

- [x] 4.1 Format demo source with Biome and shorten long expressions and declarations. Run demo checks and verify that the displayed and executed source still match.
- [x] 4.2 Fix nested listing width and add browser checks for the Bézier example and other long listings at 360 CSS pixels and desktop width with the sidebar. Verify the page and listing do not scroll horizontally and that copied source remains intact.

## 5. Integrated verification

- [x] 5.1 Run the press build and existing docs, demo and browser checks. Spot-check a rewritten operation with an interactive example in both locales.
