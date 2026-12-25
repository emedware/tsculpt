# Spec Delta

## Purpose

Expose global generation controls beyond grain, starting with a maximum edge length that bounds adaptive tessellation segment size without changing existing defaults.

## ADDED Requirements

### Requirement: Global maximum edge length

`GenerationParameters` SHALL include `maxEdgeLength` with default 0 (disabled) exposed through the generation parameter configuration; positive finite values SHALL bound adaptive extrusion sampling and non-positive or non-finite values SHALL be treated as disabled.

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

When extrusion sampling is adaptive and `maxSegmentLength` is omitted, `extrude()` SHALL use `generation.maxEdgeLength` when positive and otherwise `generation.grain`; an explicit `sampling.maxSegmentLength` SHALL take precedence.

#### Scenario: Global cap drives sample count

- **WHEN** an extrusion uses adaptive sampling without `maxSegmentLength` and `maxEdgeLength` is 0.25 for a path of length 1
- **THEN** the path is sampled into at least 4 segments

#### Scenario: Explicit sampling override

- **WHEN** `sampling.maxSegmentLength` is provided alongside a different global `maxEdgeLength`
- **THEN** the explicit `maxSegmentLength` determines the sample count

#### Scenario: Disabled control preserves grain behavior

- **WHEN** `maxEdgeLength` is 0
- **THEN** adaptive sampling uses `generation.grain` as before and existing extrusion tests pass unchanged

### Requirement: Parameter configuration visibility

The generation parameter configuration SHALL describe `maxEdgeLength` with a type and bounds supported by the parameter UI so the viewer can render a control for it.

#### Scenario: UI-compatible configuration

- **WHEN** the generation parameter configuration is loaded by the parameters panel
- **THEN** `maxEdgeLength` has a supported numeric type with a default of 0
