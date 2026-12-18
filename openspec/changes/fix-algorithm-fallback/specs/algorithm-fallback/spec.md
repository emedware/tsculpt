# Spec Delta

## Purpose

Provide predictable algorithm fallback behavior across the supported geometry workflows and their consumers.

## ADDED Requirements

### Requirement: Reliable algorithm fallback
The system SHALL satisfy the following observable behavior for supported inputs.

#### Scenario: Regression behavior
- **WHEN** users the preferred CSG WASM module cannot initialize
- **THEN** booleans execute using JSCAD and a diagnostic identifies the fallback
