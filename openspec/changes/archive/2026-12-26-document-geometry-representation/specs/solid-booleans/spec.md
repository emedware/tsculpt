# Spec Delta

## ADDED Requirements

### Requirement: Booleans consume tessellated operands

Boolean operands SHALL be treated as already-tessellated triangle meshes. Union, intersection, subtraction and hull SHALL consume the operands' existing vertices and faces, SHALL NOT resample or refine operand curves, and SHALL yield results that inherit operand tessellation with additional vertices only from boolean intersection and splitting.

#### Scenario: Curved operand keeps its sampled boundary

- **WHEN** a through-cylinder is subtracted from a box
- **THEN** the curved wall of the result is bounded by the cylinder's sampled segments and boolean intersection vertices
- **AND** the operation does not resample the cylinder at higher resolution

#### Scenario: Result inherits operand approximation

- **WHEN** a boolean is computed from low-density curved operands
- **THEN** the result's curved boundaries follow those operands' straight segments and are not replaced by a smoother analytic boundary
