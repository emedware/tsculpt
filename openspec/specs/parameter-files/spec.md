# parameter-files Specification

## Purpose

Support portable parameter documents consistently across parameterized sculpt models and repeated evaluations.

## Requirements

### Requirement: Round trip

Viewer and CLI SHALL read and write version-2 YAML and JSON with a nested model object keyed by input properties and a globals object keyed by module identity and identifier field paths, preserving inactive values. Partial model and global documents SHALL retain unspecified defaults. Inline CLI model overrides SHALL use the same object shape.

#### Scenario: Round trip in use

- **WHEN** the viewer saves root x and target.x with different values and the CLI compiles the document
- **THEN** both values SHALL round trip independently, including after a JSDoc caption edit.

### Requirement: Layering

Later sources SHALL override earlier ones per leaf in order of declaration defaults, project defaultParams, ordered profiles, document values and explicit --params. Resolution SHALL expose the winning source per path.

#### Scenario: Layering in use

- **WHEN** a file sets target.x and target.y and inline arguments override only target.y
- **THEN** target.x SHALL retain its file value.

### Requirement: Atomic validation

Unknown or duplicate keys, incompatible versions, unsafe paths and invalid types, units or bounds SHALL report the document and property path before modifying state or writing output.

#### Scenario: Atomic validation in use

- **WHEN** a document uses the caption X position for a field declared as x
- **THEN** loading SHALL fail atomically with an unknown-key diagnostic.

### Requirement: Removed parameter representations

Version-1 documents, caption-keyed module fields, legacy generation/libraries buckets and encoded `lib:` keys SHALL be rejected with actionable diagnostics. The system SHALL NOT silently translate or store removed representations.

#### Scenario: Legacy library input

- **WHEN** a caller supplies a version-1 library document or an encoded library key
- **THEN** validation identifies the removed representation and its replacement module and field path where known
- **AND** viewer state and existing output files remain unchanged

#### Scenario: Global round trip

- **WHEN** the viewer saves globals for two modules with the same field identifier and CLI loads that document
- **THEN** each module receives its own value without either value entering the model argument object
