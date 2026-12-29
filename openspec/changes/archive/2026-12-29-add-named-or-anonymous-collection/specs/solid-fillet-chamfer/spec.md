# Spec Delta

## ADDED Requirements

### Requirement: Keyed fillet stations
Solid fillet options SHALL accept station records under `radiusStations` and its `stations` alias. Concrete and computed calls SHALL interpolate by distance and use keys in diagnostics. Existing numeric, options and positional array calls SHALL retain their behavior.

#### Scenario: Reverse declaration
- **WHEN** a record lists the station at distance 10 before the station at 0
- **THEN** the profile matches an anonymous array sorted by distance

#### Scenario: Conflicting radii
- **WHEN** keyed stations first and second prescribe distinct radii at the same distance
- **THEN** the operation rejects the profile and reports both keys
