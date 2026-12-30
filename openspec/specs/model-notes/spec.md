# model-notes Specification

## Purpose

Let sculpt authors show build instructions and expected behavior alongside the interactive model.

## Requirements

### Requirement: Author notes in sculpt files

The public TypeScript API SHALL export a `note` Markdown template tag supporting interpolation. Notes emitted during sculpt-file initialization, including tracked initialization scopes that settle before the module is used, SHALL be available to every model in that file. Notes emitted during evaluation SHALL belong to the selected model and parameter values.

#### Scenario: Global and conditional helper notes
- **WHEN** a file emits a global print note and one model calls a helper that emits a parameter-dependent instruction
- **THEN** the viewer shows both notes for that evaluation
- **AND** switching to an export that does not call the helper shows only the applicable notes

#### Scenario: Tracked initialization notes
- **WHEN** a sculpt starts a suspended tracked `withGlobals` scope at module scope that emits a note
- **THEN** the note is file-wide and appears for every export and on the first render, with identical Markdown shown only once and initialization notes before model notes

### Requirement: Display notes in one sidebar panel

The viewer SHALL display nonempty notes in one Notes accordion between Parameters and Status, with global notes first. It SHALL preserve Markdown headings within the panel and show identical Markdown after indentation and outer whitespace normalization only once, keeping the first occurrence.

#### Scenario: Repeated helper calls
- **WHEN** a helper emits the same instruction twice and emits a different instruction with another argument
- **THEN** each distinct instruction appears once in first occurrence order

#### Scenario: No notes
- **WHEN** neither the file nor the evaluation emits a nonempty note
- **THEN** the viewer omits the Notes panel

### Requirement: Keep notes consistent with preview outcomes

The viewer SHALL retain notes collected before an evaluation failure and restore the corresponding notes on cache reuse. It SHALL discard stale results and refresh note content after source changes.

#### Scenario: Expected failure
- **WHEN** an example emits a note describing an expected error and the evaluation then fails
- **THEN** the viewer shows the note and continues to report the actual failure in Status

#### Scenario: Reused computation
- **WHEN** preview evaluation reuses a computation that emitted a note
- **THEN** the note remains visible even if the computation body does not execute again

#### Scenario: Updated parameters
- **WHEN** a new preview outcome replaces one whose conditional branch emitted a note
- **THEN** the old note disappears unless the new outcome also includes it
