# mesh-validation Specification

## Purpose

Provide predictable mesh validation behavior across the supported geometry workflows and their consumers.

## Requirements

### Requirement: Reliable mesh validation
Mesh analysis SHALL check face indices, vertex coordinates, triangle area, and local winding before classifying a mesh as printable.

#### Scenario: Reversed triangle in a closed cube
- **WHEN** an otherwise consistently wound closed cube contains one reversed triangle
- **THEN** analysis reports inconsistent orientation on three edges regardless of translation or total signed volume

#### Scenario: Invalid face index
- **WHEN** a face references a negative, fractional, or out-of-range vertex index
- **THEN** analysis counts that face once, excludes it from geometric totals, and reports degenerate status

#### Scenario: Non-finite coordinate
- **WHEN** a vertex has a non-finite coordinate
- **THEN** analysis counts that vertex, excludes its incident faces from geometric totals, and reports degenerate status

#### Scenario: Zero-area face
- **WHEN** a triangle has repeated or collinear vertices
- **THEN** analysis counts and excludes the face and reports degenerate status

#### Scenario: Non-manifold edge
- **WHEN** more than two faces share an edge
- **THEN** analysis counts that edge as non-manifold and excludes it from the local winding conflict count
