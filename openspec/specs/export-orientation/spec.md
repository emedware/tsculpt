# export-orientation Specification

## Purpose

Provide predictable export orientation behavior across the supported geometry workflows and their consumers.

## Requirements

### Requirement: Reliable export orientation
The system SHALL satisfy the following observable behavior for supported inputs.

#### Scenario: Regression behavior
- **WHEN** users export an asymmetric translated solid through browser and CLI
- **THEN** decoded coordinates and outward winding agree with source coordinates in both files
