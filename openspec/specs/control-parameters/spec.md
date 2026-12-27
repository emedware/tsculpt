# control-parameters Specification

## Purpose

Expose global generation controls beyond grain, starting with a maximum edge length that bounds adaptive tessellation segment size without changing existing defaults.

## Requirements

### Requirement: Global maximum edge length

`GenerationParameters` SHALL include `maxEdgeLength` with default 0 (disabled) exposed through the generation parameter configuration; positive finite values SHALL bound consecutive sampled path origins in adaptive extrusion sampling (including curved and closed paths) and non-positive or non-finite values SHALL be treated as disabled.

#### Scenario: Default configuration

- **WHEN** the generation parameter configuration is inspected
- **THEN** it includes `maxEdgeLength` with default 0

#### Scenario: Scoped global value

- **WHEN** `withGlobals` runs a function with `maxEdgeLength: 0.25`
- **THEN** `generation.maxEdgeLength` is 0.25 inside the function and the previous value is restored afterwards

#### Scenario: Invalid values are disabled

- **WHEN** `maxEdgeLength` is negative or non-finite
- **THEN** adaptive sampling behaves as if the control were disabled

### Requirement: Adaptive extrusion sampling cap

When extrusion sampling is adaptive, `extrude()` SHALL resolve the segment length from an explicit `sampling.maxSegmentLength`, then positive `generation.maxEdgeLength`, then `generation.grain`. When `maxEdgeLength` is the active control, the uniform sample count SHALL be chosen and refined so consecutive sampled path origins are no farther apart than `maxEdgeLength`, including for curved, unevenly parameterized and closed paths. When `maxSegmentLength` or `grain` is the active control, the legacy sample count SHALL be preserved.

#### Scenario: Global cap drives sample count

- **WHEN** an extrusion uses adaptive sampling without `maxSegmentLength` and `maxEdgeLength` is 0.25 for a path of length 1
- **THEN** the path is sampled into at least 4 segments

#### Scenario: Curved or closed path respects cap

- **WHEN** an extrusion uses adaptive sampling with a positive `maxEdgeLength` on a curved or closed path
- **THEN** consecutive sampled path origins are no farther apart than `maxEdgeLength`

#### Scenario: Explicit sampling override

- **WHEN** `sampling.maxSegmentLength` is provided alongside a different global `maxEdgeLength`
- **THEN** the explicit `maxSegmentLength` determines the sample count using the legacy calculation

#### Scenario: Disabled control preserves grain behavior

- **WHEN** `maxEdgeLength` is 0
- **THEN** adaptive sampling uses `generation.grain` as before, a straight path of length 1 with `grain: 0.5` produces the legacy two-ring sample count, and existing extrusion tests pass unchanged

### Requirement: Parameter configuration visibility

The generation parameter configuration SHALL describe `maxEdgeLength` with a type and bounds supported by the parameter UI so the viewer can render a control for it.

#### Scenario: UI-compatible configuration

- **WHEN** the generation parameter configuration is loaded by the parameters panel
- **THEN** `maxEdgeLength` has a supported numeric type with a default of 0

### Requirement: Chordal deviation control

`GenerationParameters` SHALL include `tolerance` with default 0 (disabled). A positive finite `tolerance` SHALL choose sampling segment counts so each straight segment stays within `tolerance` of the curve or surface it approximates; non-positive or non-finite values SHALL behave as disabled.

#### Scenario: Circle sagitta bound

- **WHEN** a circle of radius 10 is constructed with `tolerance: 0.1`
- **THEN** the sagitta of every chord (the largest distance from the ideal arc to the straight edge) is at most 0.1

#### Scenario: Sampled curve deviation bound

- **WHEN** a cubic Bezier is constructed with `tolerance: 0.05`
- **THEN** the midpoint of every span between consecutive samples lies within 0.05 of the straight chord between its sampled endpoints

#### Scenario: Disabled by default

- **WHEN** `tolerance` is 0
- **THEN** curves, arcs and curved primitives use the legacy grain-derived segment counts

#### Scenario: Invalid values are disabled

- **WHEN** `tolerance` is negative or non-finite
- **THEN** sampling behaves as if the control were disabled

### Requirement: Angular tessellation control

`GenerationParameters` SHALL include `angleTolerance` in radians with default 0 (disabled). A positive finite `angleTolerance` SHALL bound the angle between consecutive facets around the curved direction; non-positive or non-finite values SHALL behave as disabled.

#### Scenario: Circle segment angle

- **WHEN** a circle is constructed with `angleTolerance: Math.PI / 8`
- **THEN** it has at least 16 segments so the angle between consecutive segments is at most `Math.PI / 8`

#### Scenario: Swept extrusion segment angle

- **WHEN** a linear extrusion uses `twist: Math.PI / 2` and `angleTolerance: Math.PI / 16`
- **THEN** the twist is sampled in at least 8 steps

#### Scenario: Disabled by default

- **WHEN** `angleTolerance` is 0
- **THEN** curved shapes and primitives keep the legacy segment counts, including per-shape minimums such as 8 segments for a circle

#### Scenario: Invalid values are disabled

- **WHEN** `angleTolerance` is negative or non-finite
- **THEN** sampling behaves as if the control were disabled

### Requirement: Minimum edge length control

`GenerationParameters` SHALL include `minEdgeLength` with default 0 (disabled). A positive finite `minEdgeLength` SHALL cap sampling segment counts so sampled edges are not shorter than `minEdgeLength`, except where the cap would go below the constructor's structural minimum, which wins. Non-positive or non-finite values SHALL behave as disabled.

#### Scenario: Segment count is capped

- **WHEN** a circle of radius 10 is constructed with `minEdgeLength: 2`
- **THEN** it has at most 31 segments and every chord edge is at least 2 long

#### Scenario: Structural minimum wins

- **WHEN** a circle of radius 0.2 is constructed with `minEdgeLength: 5`
- **THEN** construction succeeds and the circle keeps its structural minimum of 8 segments

#### Scenario: Disabled by default

- **WHEN** `minEdgeLength` is 0
- **THEN** segment counts are unchanged from the legacy grain-derived values

#### Scenario: Invalid values are disabled

- **WHEN** `minEdgeLength` is negative or non-finite
- **THEN** sampling behaves as if the control were disabled

### Requirement: Combining tessellation controls

An explicit per-constructor `segments` option SHALL override every global tessellation control. Otherwise the segment count SHALL be the largest count required by the active controls (the grain estimate, `tolerance` and `angleTolerance`), capped by `minEdgeLength` down to the constructor's structural minimum. With all three controls at 0, existing geometry SHALL be unchanged.

#### Scenario: Explicit segments wins

- **WHEN** a circle is constructed with `segments: 4` and `tolerance: 0.001`
- **THEN** the circle has exactly 4 segments

#### Scenario: Largest requirement wins

- **WHEN** a circle of radius 10 is constructed with `tolerance: 0.1` and `angleTolerance: Math.PI / 8`
- **THEN** the segment count equals the larger of the two requirements and both bounds hold

#### Scenario: Defaults preserve existing geometry

- **WHEN** `tolerance`, `angleTolerance` and `minEdgeLength` are all 0
- **THEN** existing shape, curve, primitive and extrusion tests produce unchanged geometry

### Requirement: Tessellation control configuration visibility

`globalsConfig` SHALL describe `tolerance`, `angleTolerance` and `minEdgeLength` with numeric types, default 0 and non-negative bounds supported by the parameter UI so the viewer can render a control for each.

#### Scenario: UI-compatible configuration

- **WHEN** the generation parameter configuration is loaded by the parameters panel
- **THEN** each of `tolerance`, `angleTolerance` and `minEdgeLength` has a supported numeric type, default 0 and non-negative bounds

### Requirement: Scoped tessellation controls

`withGlobals` SHALL apply partial overrides of `tolerance`, `angleTolerance` and `minEdgeLength` and restore the previous values afterwards, like `maxEdgeLength`.

#### Scenario: Scoped tessellation controls

- **WHEN** `withGlobals` runs a function with `{ tolerance: 0.05, minEdgeLength: 1 }`
- **THEN** `generation.tolerance` is 0.05 and `generation.minEdgeLength` is 1 inside the function and the previous values are restored afterwards

### Requirement: Automatic curved sampling edge-length cap

Positive generation.maxEdgeLength SHALL bound automatically sampled curved chords on supported constructors, with explicit segment requests retaining precedence.

#### Scenario: Sample a circular primitive

- **WHEN** a cylinder is automatically tessellated with a positive maximum sampled edge length
- **THEN** consecutive rim vertices lie within the requested distance and explicit segments still select the stated count
