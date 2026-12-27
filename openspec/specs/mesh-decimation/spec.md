# mesh-decimation Specification

## Purpose

Decimation can reduce triangle counts toward the requested target while preserving boundary loops and manifold topology on supported inputs.

## Requirements

### Requirement: Topology-preserving triangle reduction

Decimation SHALL reduce triangle counts toward the requested target while preserving boundary loops and manifold topology on supported inputs.

#### Scenario: Simplify a closed mesh

- **WHEN** a closed manifold mesh is decimated
- **THEN** the result remains closed and reports if further collapses would violate topology before the target is reached
