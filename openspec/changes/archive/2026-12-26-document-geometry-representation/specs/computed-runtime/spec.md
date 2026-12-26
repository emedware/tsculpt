# Spec Delta

## ADDED Requirements

### Requirement: Geometry results are cached as resolved vertices

Geometry computation nodes SHALL cache the concrete vertex or mesh result they resolve to, so an unchanged node is reused without repeating tessellation or boolean work. Invalidating a node SHALL clear its cached geometry.

#### Scenario: Reused geometry node

- **WHEN** a geometry node with a resolved contour or mesh is computed again without invalidation
- **THEN** the caller receives the cached resolved geometry without rerunning its constructor or operation

#### Scenario: Invalidated geometry recomputes

- **WHEN** a geometry node is invalidated
- **THEN** its cached geometry is cleared and the next compute produces a new result

#### Scenario: Unchanged shared input

- **WHEN** a derived geometry node is invalidated directly while its upstream operand node is not
- **THEN** recomputing the derived node reuses the upstream node's cached resolved geometry
