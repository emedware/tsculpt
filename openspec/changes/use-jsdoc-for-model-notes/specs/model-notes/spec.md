# Spec Delta

## ADDED Requirements

### Requirement: Author notes with sculpt JSDoc

The viewer SHALL use leading JSDoc blocks before the first top-level statement as file-wide notes when that statement is an import. It SHALL use JSDoc attached to the selected model's declaration or export as model-specific notes. The public TypeScript API SHALL remove the runtime note tag.

#### Scenario: Multiple file-wide blocks
- **WHEN** a sculpt file starts with two JSDoc blocks followed by an import
- **THEN** both blocks appear in source order for every displayed export without requiring a JSDoc tag

#### Scenario: Initial model in a file without imports
- **WHEN** the first statement is a model declaration with attached JSDoc
- **THEN** the documentation appears only for that model

#### Scenario: Documentation belongs to the selected export
- **WHEN** the viewer switches from a documented named or default export to another model
- **THEN** the viewer shows the new selection's attached documentation and shared file notes
- **AND** JSDoc for unrelated helpers does not appear solely because a model calls them

### Requirement: Display JSDoc notes in one sidebar panel

The viewer SHALL display nonempty JSDoc descriptions as Markdown in one Notes accordion between Parameters and Status, with file-wide blocks first. It SHALL preserve Markdown headings and show identical Markdown after indentation and outer whitespace normalization only once, keeping the first occurrence.

#### Scenario: Repeated description
- **WHEN** a file-wide block and the selected export have identical descriptions
- **THEN** the viewer shows one copy

#### Scenario: No notes
- **WHEN** neither the file nor the selected export has a nonempty JSDoc description
- **THEN** the viewer omits the Notes panel

### Requirement: Keep notes consistent with source and selection

The viewer SHALL show documentation for the current source and selection independently of geometry evaluation. It SHALL refresh documentation after source changes and discard metadata from stale selections.

#### Scenario: Expected failure
- **WHEN** a documented model throws while generating geometry
- **THEN** the viewer shows its expected-behavior description and reports the actual failure in Status

#### Scenario: Parameter edits and cached geometry
- **WHEN** a user edits parameters or the viewer reuses cached geometry for the same source and export
- **THEN** the same source documentation remains available

#### Scenario: Comment-only hot reload
- **WHEN** the selected model's JSDoc changes
- **THEN** the viewer replaces the old description with the updated one

## REMOVED Requirements

### Requirement: Author notes in sculpt files

**Reason**

Source JSDoc replaces runtime note emission.

**Migration**

See the Author notes with sculpt JSDoc requirement.

### Requirement: Display notes in one sidebar panel

**Reason**

Descriptions now come from file and model JSDoc.

**Migration**

See the Display JSDoc notes in one sidebar panel requirement.

### Requirement: Keep notes consistent with preview outcomes

**Reason**

Source metadata replaces evaluation and cache replay.

**Migration**

See the Keep notes consistent with source and selection requirement.
