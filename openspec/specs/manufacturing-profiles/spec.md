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
