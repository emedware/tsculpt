1	unify-algorithm-registration	Establish consistent backend selection first.
2	fix-algorithm-fallback	Make unavailable WASM recover through JSCAD.
3	fix-cli-algorithm-registration	Connect CLI compilation to the shared initialization.
4	add-geometry-integration-tests	Establish real-backend checks before changing geometry algorithms.
5	fix-axis-rotation	Correct transformations used by geometry fixtures.
6	fix-mesh-validation	Make geometry diagnostics trustworthy.
7	fix-csg-intersection	Fix the confirmed incomplete-solid regression.
8	fix-convex-hull	Replace the incomplete hull implementation.
9	improve-mesh-repair	Build repair on the corrected validation.
10	fix-cli-temp-files	Make module evaluation safe for concurrent compilation.
11	fix-config-loading	Follow the temporary-module work it depends on.
12	unify-export-orientation	Apply the deliberate browser export compatibility change last.