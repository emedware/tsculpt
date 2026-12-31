# Spec Delta

## MODIFIED Requirements

### Requirement: Adaptive extrusion sampling cap

Adaptive extrusion SHALL honor explicit `sampling.maxSegmentLength` using its legacy calculation. Otherwise it SHALL start from positive `generation.maxEdgeLength` or fall back to grain, refining to satisfy active deviation, angle and maximum distances between consecutive path origins, including uneven and closed paths. Without active bounds it SHALL preserve the legacy count.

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

- **WHEN** `maxEdgeLength` is 0 and no accuracy bounds are enabled
- **THEN** adaptive sampling uses `generation.grain` as before, a straight path of length 1 with `grain: 0.5` produces the legacy two-ring sample count, and existing extrusion tests pass unchanged

### Requirement: Minimum edge length control

`GenerationParameters` SHALL include `minEdgeLength` with default 0 (disabled). A positive finite `minEdgeLength` SHALL cap sampling segment counts so sampled edges are not shorter than `minEdgeLength`, unless structural, deviation, angle or maximum chord requirements need shorter edges. Report a relaxed preference. Non-positive or non-finite values SHALL behave as disabled.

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

An explicit per-constructor `segments` option SHALL override every global tessellation control. Automatic samplers SHALL meet structural, deviation, angle and maximum sampled chord requirements together. Minimum length may reduce only excess grain-driven subdivisions. With optional controls disabled preserve legacy geometry. Exceeding a safe subdivision limit SHALL produce a diagnostic before allocation.

#### Scenario: Explicit segments wins

- **WHEN** a circle is constructed with `segments: 4` and `tolerance: 0.001`
- **THEN** the circle has exactly 4 segments

#### Scenario: Largest requirement wins

- **WHEN** a circle of radius 10 is constructed with `tolerance: 0.1` and `angleTolerance: Math.PI / 8`
- **THEN** the segment count equals the largest of the grain estimate and both requirements and both bounds hold

#### Scenario: Defaults preserve existing geometry

- **WHEN** `tolerance`, `angleTolerance` and `minEdgeLength` are all 0
- **THEN** existing shape, curve, primitive and extrusion tests produce unchanged geometry

#### Scenario: Accuracy requires shorter chords
- **WHEN** a radius 10 circle requests tolerance 0.001 and minimum edge length 2
- **THEN** deviation stays within 0.001 and the relaxed minimum is reported
