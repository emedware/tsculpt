## ADDED Requirements

### Requirement: Path-addressed presets and batch axes

Model presets SHALL merge nested objects by leaf. Field locks, matrix axes, resets and provenance SHALL identify individual model paths. Batch preflight SHALL validate paths against the selected exports and record the resolved nested settings.

#### Scenario: Independent axes and locks

- **WHEN** a preset changes x and target.x while model:target.x is locked
- **THEN** x SHALL update and target.x SHALL retain its value with the skip reported at its path.
