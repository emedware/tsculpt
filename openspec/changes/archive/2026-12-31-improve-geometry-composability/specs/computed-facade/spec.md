## ADDED Requirements

### Requirement: Composable printable geometry

The public facade SHALL accept concrete and deferred geometry throughout the brick and plate construction and resolve the returned expression at the viewer or CLI evaluation boundary.

#### Scenario: A patterned hollow part

- **WHEN** a sculpt patterns the studs and underside tubes, combines them with the body and subtracts the cavity and bores
- **THEN** the complete expression SHALL type-check and evaluate without author-side compute calls, casts or execution caches
- **AND** viewer and CLI SHALL produce matching dimensions and closed parts for both supported heights
