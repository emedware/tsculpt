# Spec Delta

## ADDED Requirements

### Requirement: Keyed mating features
Mating features SHALL accept keyed footprint payloads alongside arrays with required IDs. Equivalent forms SHALL preserve geometry, measured gaps and feature survival checks.

#### Scenario: Key survives
- **WHEN** a caller supplies a viable keyed alignment footprint
- **THEN** both members and reported gaps match the equivalent identified array

#### Scenario: Key collapses
- **WHEN** an offset eliminates the footprint named alignment
- **THEN** the error names alignment and the failed allowance before returning either member
