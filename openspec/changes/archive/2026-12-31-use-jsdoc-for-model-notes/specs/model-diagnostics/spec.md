# Spec Delta

## MODIFIED Requirements

### Requirement: Evaluation diagnostics

Each managed sculpt evaluation SHALL collect findings in emission order with severity, code, source and message. The public API SHALL provide the tagged template functions `info`, `warn`, and `error`, each accepting a `TemplateStringsArray` and interpolation values. `assert(condition)` SHALL return those functions when the condition is falsy and no-op counterparts when it is truthy.

#### Scenario: Multiple findings
- **WHEN** a model reports through `assert(false).error`, awaits a computation, reports through `assert(false).warn` and uses the direct `info` tag
- **THEN** all three messages appear in order and the model can return preview geometry

#### Scenario: Concurrent evaluations
- **WHEN** two independent managed evaluations overlap across awaits, including awaited child operations
- **THEN** each receives only its own findings

#### Scenario: Direct and conditional tags
- **WHEN** a model uses all three direct tags and the corresponding tags from `assert(0)` and `assert(1)`, with model values interpolated in each message
- **THEN** the direct and falsy-condition messages preserve their respective severities and interpolated values
- **AND** the truthy-condition tags emit no findings

### Requirement: CLI enforcement

Compilation SHALL print findings at or above the chosen verbosity threshold with severity and source to stderr. Supported levels SHALL be `info`, `warn` (default), and `error`, in increasing severity. Compilation SHALL exit with status 1 before writing geometry if any error is present. The display threshold SHALL affect reporting only.

#### Scenario: Failed build
- **WHEN** a model returns geometry with two errors
- **THEN** both appear on stderr, the command exits 1 and any existing output remains unchanged

#### Scenario: Advisory findings
- **WHEN** an otherwise successful model has only warnings and information
- **THEN** compilation writes geometry and exits 0
- **AND** the default threshold displays warnings, the info threshold displays both, and the error threshold displays neither

### Requirement: Interactive status

The viewer and Press demos SHALL display current diagnostic counts, highest severity and accessible expandable messages while keeping available geometry visible. They SHALL clear previous findings on reevaluation and ignore superseded results. Viewer export SHALL reject geometry whose export evaluation reports an error, including geometry reused from a previous evaluation.

#### Scenario: Recoverable error
- **WHEN** a model returns a mesh with an error and a warning
- **THEN** the preview remains visible and both messages are available from the error status
- **AND** attempting to export that geometry produces no download

#### Scenario: Corrected model
- **WHEN** a clean evaluation replaces an earlier run and a cancelled run finishes late
- **THEN** neither earlier run contributes messages to the current status
- **AND** a clean export evaluation can produce a download

#### Scenario: Error specific to export settings
- **WHEN** the preview is clean but a final-grain or preset export evaluation reports an error
- **THEN** the export reports the failure and produces no download

### Requirement: Tracked module initialization

TSculpt SHALL track managed scopes started while a sculpt module initializes and await them, including suspended work and work they spawn, before exports, metadata or renders use the module, without requiring top-level `await`. Authors SHALL NOT need to force resolution or manage context.

#### Scenario: Tracked module initialization without top-level await
- **WHEN** a sculpt module starts an ordinary public `withGlobals` scope during module initialization without top-level `await`, including a scope that suspends and emits a finding
- **THEN** TSculpt waits for that scope and any work it spawns to settle before entries, workspace metadata or a render use the module
- **AND** its finding is reported once as file-wide initialization feedback, with previous globals restored

#### Scenario: Failing tracked module initialization
- **WHEN** tracked module-initialization work throws synchronously or rejects after a suspension
- **THEN** the first module request that waited on it fails with the collected initialization findings, ownership is released cleanly, and a later independent request does not reuse the failed partial state

#### Scenario: Managed initialization inside an owned render
- **WHEN** the first render triggers module initialization under its owner while metadata has not initialized the module
- **THEN** initialization findings settle before parameter invalidation and export evaluation, and each finding appears once in that render
