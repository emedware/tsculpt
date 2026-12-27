# mesh-projection Specification

## Purpose

Projection can return the union of mesh triangles projected into the requested plane frame as a contour.

## Requirements

### Requirement: Orthographic mesh projection

Projection SHALL return the union of mesh triangles projected into the requested plane frame as a contour.

#### Scenario: Project a box

- **WHEN** a box is projected onto a plane parallel to a face
- **THEN** the contour is that face’s footprint without duplicate regions
