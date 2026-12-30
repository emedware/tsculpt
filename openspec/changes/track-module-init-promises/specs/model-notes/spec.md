## MODIFIED Requirements

### Requirement: Author notes in sculpt files

The public TypeScript API SHALL export a `note` Markdown template tag supporting interpolation. Notes emitted during sculpt-file initialization, including tracked initialization scopes that settle before the module is used, SHALL be available to every model in that file. Notes emitted during evaluation SHALL belong to the selected model and parameter values.

#### Scenario: Global and conditional helper notes
- **WHEN** a file emits a global print note and one model calls a helper that emits a parameter-dependent instruction
- **THEN** the viewer shows both notes for that evaluation
- **AND** switching to an export that does not call the helper shows only the applicable notes

#### Scenario: Tracked initialization notes
- **WHEN** a sculpt starts a suspended tracked `withGlobals` scope at module scope that emits a note
- **THEN** the note is file-wide and appears for every export and on the first render, with identical Markdown shown only once and initialization notes before model notes
