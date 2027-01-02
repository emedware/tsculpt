## MODIFIED Requirements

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

## ADDED Requirements

### Requirement: Captions do not identify global controls

Module global controls SHALL use identifier paths for edits and dependencies, with JSDoc captions for display. Identical captions in different modules SHALL remain independent. Global edits SHALL never add fields to reconstructed model arguments.

#### Scenario: Two modules share a caption

- **WHEN** two reachable modules expose a width control captioned Width and the user edits one
- **THEN** only that module's field changes and the model argument object remains unchanged
