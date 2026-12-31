# manufacturing-profiles Specification

## Purpose

Support optional printer and material catalogs consistently across parameterized sculpt models and repeated evaluations.

## Requirements

### Requirement: Optional catalogs

Only reachable manufacturing controls SHALL appear. Printer settings SHALL include model, nozzle, layer height and volume. Material settings SHALL include density, shrinkage and wall guidance. Validation SHALL expose overridable wall, feature and overhang limits.

#### Scenario: Optional catalogs in use

- **WHEN** a model uses only material density for mass
- **THEN** the material selection is available without unrelated fit controls

### Requirement: Calibration

Users SHALL generate labeled gap coupons and store press, snug, sliding and loose fits per process, material, printer, orientation and feature type. A missing requested calibration SHALL be diagnosed.

#### Scenario: Calibration in use

- **WHEN** a sliding coupon is calibrated for horizontal bores and a vertical bore requests that fit without a matching record
- **THEN** the missing context is reported instead of reusing the horizontal correction

### Requirement: Compensation

Opt-in XY and Z shrinkage, internal hole correction and first-layer relief SHALL retain nominal dimensions for comparison and flag duplicate declared slicer corrections.

#### Scenario: Compensation in use

- **WHEN** a corrected mesh is previewed then exported with the same profile
- **THEN** the export applies the corrections once and lists nominal and compensated dimensions

### Requirement: Evaluation-scoped printing parameters

The viewer and CLI SHALL expose one shared material selection for reachable material-dependent operations. Exports SHALL consume it without redeclaring catalog metadata or mapping library parameter labels.

#### Scenario: Changing a saved material selection

- **WHEN** a rack or enclosure is evaluated with the same saved printer and material in the viewer and CLI
- **THEN** each dependent feature SHALL use the matching calibration and report its source and resolved per-side allowance consistently
- **AND** unrelated controls SHALL stay absent and nominal stock dimensions SHALL be preserved

#### Scenario: No matching calibration

- **WHEN** a calibrated relationship lacks a record for the selected context
- **THEN** evaluation SHALL identify the missing calibration without synthesizing a measured record
- **AND** an explicit allowance override of zero SHALL resolve as zero independently of automatic selection.

#### Scenario: Consumer operation alone exposes shared material

- **WHEN** a sculpt exports only a model using a material-dependent manufacturing operation without exporting a library descriptor
- **THEN** the viewer SHALL expose the shared Material control for that operation
- **AND** the CLI SHALL accept the same saved PETG selection through the inferred manufacturing descriptor

#### Scenario: Fixed relationship fit is not a shared control

- **WHEN** a relationship call supplies its own defined `fit`, including through a simple local const binding such as `const options = { fit: 'sliding' } as const`
- **THEN** static discovery SHALL expose Material and omit the shared `Fit` control
- **AND** a call without relationship fit SHALL expose Material and shared `Fit`
- **AND** when the fit value could be undefined (such as `const fit = undefined; matingPair(profile, { fit })`), shared `Fit` SHALL remain available as conditional

#### Scenario: Explicit zero through saved shared controls

- **WHEN** shared input allowance is configured as `Input allowance mode: explicit` with `Input allowance per side: 0`
- **THEN** evaluation SHALL resolve an explicit zero allowance rather than automatic calibration
- **AND** legacy saved values that omit the mode and use `0` SHALL continue to resolve as automatic, while non-zero legacy values remain explicit

#### Scenario: Host-managed evaluation ownership and partial evaluations

- **WHEN** a host runs an evaluation under a printing context, including an evaluation with an empty selection that still participates in host ownership
- **THEN** manufacturing operations SHALL observe that evaluation's printing context across awaited work
- **AND** hosts SHALL use the explicit root/queue entry point (`withPrintingEvaluation`) for independent evaluations so roots launched while another turn is held queue and are serialized on fallback hosts
- **AND** the host MAY serialize independent evaluations to provide this guarantee, and SHALL release the context on success or failure in `finally` before admitting the next evaluation
- **AND** root evaluations SHALL NOT inherit fields from an outer or previous context
- **AND** hosts with native async context SHALL keep concurrent evaluations isolated so a partial selection never inherits another in-flight evaluation's values
- **AND** fallback hosts without a native async-context primitive SHALL serialize root evaluations and SHALL NOT promise ambient isolation for arbitrary unwrapped reads while a turn is held
- **AND** a nested request for a different context SHALL either run in isolation without inheriting outer fields or fail explicitly before invoking its callback or changing the active context, while same-context nested overlays behave consistently
- **AND** `calibrationRecords` function exports that read the printing context SHALL be evaluated inside the host-managed printing context in both CLI and viewer worker paths

#### Scenario: Shared selection consumed by operations

- **WHEN** an operation runs under an active printing context without local allowance, validation, material or compensation arguments
- **THEN** `printThread`/`threadPair` SHALL resolve the shared fit and calibration
- **AND** `analyzePrintFeatures` and `drainCavities` SHALL consume the shared validation/material guidance
- **AND** compensation and hole-correction helpers SHALL fall back to the shared compensation profile (`compensateMesh` resolves it when the computed mesh resolves inside the evaluation), while input allowance resolution SHALL remain independent of process compensation/hole correction
- **AND** static reachability SHALL advertise only controls those operations actually consume.
