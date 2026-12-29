# mating-fits Specification

## Purpose

Support matched interfaces and signed clearance consistently across parameterized sculpt models and repeated evaluations.

## Requirements

### Requirement: Allowance resolution

Explicit per-side clearance SHALL override a named calibrated fit, then the manufacturing default, then zero. Negative means interference. Unknown requested fits SHALL fail. Sampling settings SHALL leave nominal clearance unchanged.

#### Scenario: Allowance resolution in use

- **WHEN** a fixed 10 mm pin uses +0.15 mm clearance then −0.05 mm
- **THEN** the bores are 10.30 mm and 9.90 mm respectively before process compensation

### Requirement: Distribution

Round, asymmetric, keyed, polygonal and tapered profiles SHALL support keeping either member fixed or splitting allowance, independent axial play and an explicit seating depth.

#### Scenario: Distribution in use

- **WHEN** a keyed pair splits 0.2 mm evenly with 0.3 mm axial play
- **THEN** each side offsets by 0.1 mm in opposite directions and the stop gap is 0.3 mm

### Requirement: Failure reporting

The operation SHALL reject collapsed or lost features and report sampled versus requested gaps.

#### Scenario: Failure reporting in use

- **WHEN** a negative offset eliminates a key
- **THEN** the key and failed allowance are identified before returning either member

### Requirement: Keyed mating features

Mating features SHALL accept keyed footprint payloads alongside arrays with required IDs. Equivalent forms SHALL preserve geometry, measured gaps and feature survival checks.

#### Scenario: Key survives

- **WHEN** a caller supplies a viable keyed alignment footprint
- **THEN** both members and reported gaps match the equivalent identified array

#### Scenario: Key collapses

- **WHEN** an offset eliminates the footprint named alignment
- **THEN** the error names alignment and the failed allowance before returning either member
