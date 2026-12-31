# build-volume-splitting Specification

## Purpose

Support build-volume splitting consistently across parameterized sculpt models and repeated evaluations.

## Requirements

### Requirement: Build-volume splitting

The public API SHALL split oversized parts into printable pieces with registration keys, assembly clearance, glue relief and individually oriented exports.

#### Scenario: Build-volume splitting in use

- **WHEN** a 300 mm beam is split for a 200 mm bed
- **THEN** every keyed piece fits after orientation and reconstructs the original assembly within clearance

#### Scenario: Additional behavior for build volume splitting

- **WHEN** registration keys push a candidate piece outside the envelope
- **THEN** the split is revised or rejected before export

### Requirement: Invalid or unresolved inputs

When no allowed split clears protected regions, the operation SHALL report the obstructing constraints without emitting partial pieces.

#### Scenario: Invalid or unresolved inputs in use

- **WHEN** no allowed split clears protected regions
- **THEN** the operation must report the obstructing constraints without emitting partial pieces.
