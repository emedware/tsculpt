# parameter-workspace Specification

## Purpose

Support relevant controls and isolated updates consistently across parameterized sculpt models and repeated evaluations.

## Requirements

### Requirement: Discovery

The viewer SHALL display the union of model controls and reachable registered module global controls, distinguishing active, conditional and disabled unrelated values. Search, collapsible groups and a relevant-only toggle SHALL preserve hidden values.

#### Scenario: Discovery in use

- **WHEN** a box-only model imports an unused registered module, then a conditional curved part is added
- **THEN** unused library settings stay hidden, curve settings become discoverable even before the branch runs and unrelated exports show them disabled

### Requirement: Scoped updates

Module global controls SHALL be addressed by structured module identity and identifier field path, without encoded `lib:` keys. Preview and final quality SHALL be independently configurable. Edits SHALL invalidate dependent computations without affecting other open files or concurrent exports.

#### Scenario: Scoped updates in use

- **WHEN** two previews use different grain and only one changes foot angle
- **THEN** the other preview retains its sampling and unaffected cached nodes are reused

### Requirement: Dependencies

Controls SHALL support units, conditional visibility, derived dimensions, cross-field validation and read-only outputs such as mass and cost. Cycles SHALL identify their path.

#### Scenario: Dependencies in use

- **WHEN** a derived radius exceeds the available wall or depends on itself
- **THEN** the viewer reports the failing relationship and retains the last valid result

### Requirement: Bucket field discovery and captions

The viewer SHALL discover scalar inputs and the fields of each declared bucket mount or projection per export, including their types, bounds, choices, units and presentation metadata. The first JSDoc summary line SHALL supply the caption with the property name as fallback. Dependencies, edits and validation SHALL resolve by field path.

#### Scenario: Two controls with identical captions

- **WHEN** root x and target.x both display X position and the user edits the nested control
- **THEN** only target.x SHALL change, and switching exports SHALL preserve the inactive model values.

### Requirement: Captions do not identify global controls

Module global controls SHALL use identifier paths for edits and dependencies, with JSDoc captions for display. Identical captions in different modules SHALL remain independent. Global edits SHALL never add fields to reconstructed model arguments.

#### Scenario: Two modules share a caption

- **WHEN** two reachable modules expose a width control captioned Width and the user edits one
- **THEN** only that module's field changes and the model argument object remains unchanged
