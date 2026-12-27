# Spec Delta

## ADDED Requirements

### Requirement: Closed planar intersection of a socketed solid

Intersecting a closed socketed hub with a box that clips only its tip SHALL return a closed mesh with the retained features and the planar cut face.

#### Scenario: Trim the pointed hub

- **WHEN** a keep box clips only the underside tip
- **THEN** the triangular cut face lies on the box plane, sockets are preserved, and all edges have two oppositely directed incidences
