## ADDED Requirements

### Requirement: Bucket field discovery and captions

The viewer SHALL discover scalar inputs and the fields of each declared bucket mount or projection per export, including their types, bounds, choices, units and presentation metadata. The first JSDoc summary line SHALL supply the caption with the property name as fallback. Dependencies, edits and validation SHALL resolve by field path.

#### Scenario: Two controls with identical captions

- **WHEN** root x and target.x both display X position and the user edits the nested control
- **THEN** only target.x SHALL change, and switching exports SHALL preserve the inactive model values.
