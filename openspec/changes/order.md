V	unify-algorithm-registration	Establish consistent backend selection first.
V	fix-algorithm-fallback	Make unavailable WASM recover through JSCAD.
V	fix-cli-algorithm-registration	Connect CLI compilation to the shared initialization.
V	add-geometry-integration-tests	Establish real-backend checks before changing geometry algorithms.
V	fix-axis-rotation	Correct transformations used by geometry fixtures.
V	fix-mesh-validation	Make geometry diagnostics trustworthy.
V	fix-csg-intersection	Fix the confirmed incomplete-solid regression.
V	fix-convex-hull	Replace the incomplete hull implementation.
V	improve-mesh-repair	Build repair on the corrected validation.
10	fix-cli-temp-files	Make module evaluation safe for concurrent compilation.
11	fix-config-loading	Follow the temporary-module work it depends on.
12	unify-export-orientation	Apply the deliberate browser export compatibility change last.