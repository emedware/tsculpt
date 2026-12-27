# solid-intersection Specification

## Purpose

Provide predictable solid intersection behavior across the supported geometry workflows and their consumers.

## Requirements

### Requirement: Reliable solid intersection
The system SHALL satisfy the following observable behavior for supported inputs.

#### Scenario: Regression behavior
- **WHEN** users intersect boxes [0,3]×[0,2]×[0,2] and [2,5]×[0,2]×[0,2]
- **THEN** the result is the closed slab [2,3]×[0,2]×[0,2] with volume four

### Requirement: Closed planar intersection of a socketed solid

Intersecting a closed socketed hub with a box that clips only its tip SHALL return a closed mesh with the retained features and the planar cut face.

#### Scenario: Trim the pointed hub

- **WHEN** a keep box clips only the underside tip
- **THEN** the triangular cut face lies on the box plane, sockets are preserved, and all edges have two oppositely directed incidences
