# Spec Delta

## ADDED Requirements

### Requirement: Packaged planar mesh repair

The packaged CLI SHALL compile a sculpt that repairs a supported planar hole and returns the repaired geometry.

#### Scenario: Repair and export

- **WHEN** an installed CLI runs a sculpt that repairs a simple concave planar hole
- **THEN** compilation succeeds and the exported cap is nonoverlapping and consistently wound
