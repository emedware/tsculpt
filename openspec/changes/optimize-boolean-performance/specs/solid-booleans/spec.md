# Spec Delta

## ADDED Requirements

### Requirement: Compact boolean results

Booleans SHALL merge redundant coplanar fragments and avoid re-splitting operand surfaces away from actual intersection boundaries so that the result face count stays within a small multiple of the combined operand face count while preserving bounds, volume within tolerance and the closed, manifold, consistently oriented output contract.

#### Scenario: Multi-stud brick stays compact

- **WHEN** a box is unioned with eight 48-segment stud cylinders, a cavity is subtracted and three rings are unioned
- **THEN** the final mesh stays within a bounded multiple of the operand triangle count (target at most 5,000 triangles versus the 250,766-face baseline)
- **AND** its bounds, volume within tolerance, closed topology and printability match the unoptimized geometry

#### Scenario: Sequential reduction does not accumulate fragmentation

- **WHEN** eight stud cylinders are unioned with the box one after another
- **THEN** the accumulated mesh does not accumulate redundant splits at each step and its face count remains within the same bound
- **AND** it stays closed, manifold, consistently oriented and printable
