## ADDED Requirements

### Requirement: Evaluation-scoped printing parameters

The viewer and CLI SHALL expose one shared material selection for reachable material-dependent operations. Exports SHALL consume it without redeclaring catalog metadata or mapping library parameter labels.

#### Scenario: Changing a saved material selection

- **WHEN** a rack or enclosure is evaluated with the same saved printer and material in the viewer and CLI
- **THEN** each dependent feature SHALL use the matching calibration and report its source and resolved per-side allowance consistently
- **AND** unrelated controls SHALL stay absent and nominal stock dimensions SHALL be preserved

#### Scenario: No matching calibration

- **WHEN** a calibrated relationship lacks a record for the selected context
- **THEN** evaluation SHALL identify the missing calibration without synthesizing a measured record
- **AND** an explicit allowance override of zero SHALL resolve as zero independently of automatic selection.
