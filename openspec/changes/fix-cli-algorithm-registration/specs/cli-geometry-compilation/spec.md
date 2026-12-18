# Spec Delta

## Purpose

Provide predictable cli geometry compilation behavior across the supported geometry workflows and their consumers.

## ADDED Requirements

### Requirement: Reliable cli geometry compilation
The system SHALL satisfy the following observable behavior for supported inputs.

#### Scenario: Regression behavior
- **WHEN** users compile a sculpt containing subtraction through the packaged CLI
- **THEN** the process succeeds and exports the expected closed solid
