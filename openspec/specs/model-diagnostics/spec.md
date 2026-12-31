# model-diagnostics Specification

## Purpose

Give sculpt authors consistent feedback from built-in checks and custom assertions across interactive previews and command-line compilation.

## Requirements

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

### Requirement: Structured evaluation lifetime

TSculpt SHALL keep the collector and applicable globals live through module initialization, model execution, implicit geometry resolution, awaited operations, automatic checks and all framework-managed evaluation work. Authors SHALL NOT need to force resolution or manage context. Attribution is unsupported for detached, unawaited user callbacks outliving evaluation; expired handles SHALL still reject.

#### Scenario: Deferred geometry emits findings
- **WHEN** an ordinary model returns a lazy `Computed` chain whose implicit resolution suspends, emits a helper message and triggers an automatic error after the export returns
- **THEN** CLI, worker and Press each collect both findings once in emission order under the model settings before finalizing the result
- **AND** CLI blocks writes, interactive hosts retain available geometry, and an overlapping independent evaluation receives neither finding

#### Scenario: Deferred failure with outstanding work
- **WHEN** deferred resolution emits a finding and rejects while another framework branch is pending
- **THEN** TSculpt waits for completion or settled cancellation of outstanding work before releasing ownership, preserves findings once on failure and restores settings for the next evaluation

### Requirement: Evaluation ownership and progress

Only hosts and advanced callers creating nested scopes SHALL manage ownership. Models SHALL need no context, extra modeling or geometry parameters, or changes to `assert`, `warn` or `info`. Free `withDiagnostics` and standalone globals roots SHALL stay isolated across awaits; `scope.withDiagnostics` SHALL share its owner's collector without waiting for root exit. After each scenario a fresh root SHALL finish with only its own new message.

#### Scenario: Owned nesting through either globals wrapper
- **WHEN** a root emits `before`, enters owner-bound `withGlobals` or `withGlobalsRoot` (test both), awaits, runs a bound child emitting `inner` and returning 7, then emits `after`
- **THEN** the child returns 7 with `[before, inner]` and the root completes with `[before, inner, after]` without duplicates
- **AND** during module initialization and model execution an ordinary `withGlobals` override directly under the generation entry works after await without an owner argument, supports synchronous implicit nesting and restores parent settings

#### Scenario: Deeper asynchronous overrides
- **WHEN** under a standalone public or host-owned generation entry a public override awaits, enters `parent.withGlobals` using its callback handle and repeats after await using the new child handle
- **THEN** every level completes without waiting for ancestor exit, sees its own settings, shares the report and restores its immediate parent on success or failure
- **AND** deeper asynchronous descendants require this parent-bound form for portable behavior, not another implicit free call

#### Scenario: Delayed siblings remain siblings
- **WHEN** one override is suspended and the same parent starts another after await (test ordinary generation-entry siblings and explicitly bound siblings)
- **THEN** the second waits without changing the first's settings, runs after the first restores the parent and leaves the parent unchanged on exit

#### Scenario: Expired child and root handles
- **WHEN** a captured globals or diagnostics callback handle is used after its callback settles, while its parent or another evaluation is active
- **THEN** bound operations reject with `DiagnosticScopeExpiredError` without running the callback, mutating globals or appending findings

#### Scenario: Timer callback nesting
- **WHEN** the root awaits a timer whose callback invokes the captured scope's nested evaluation after suspension
- **THEN** that child completes before the root exits and its finding appears once between the root's before and after messages

#### Scenario: Standalone globals overlap
- **WHEN** a standalone `withGlobals` or `withGlobalsRoot` and an independent `withDiagnostics` are submitted in both orders, suspending the first before submitting the second and then releasing it
- **THEN** each sees only its own before/after findings, and a bound child after await in the globals callback sees the globals findings so far, never the other root's messages

#### Scenario: Failure releases ownership
- **WHEN** a child throws synchronously or rejects after await through either globals wrapper with another root queued in fallback
- **THEN** the failure carries the parent and child findings once in order, previous globals are restored, the queued root completes cleanly and the expired handle cannot write to a later report

### Requirement: Worker parallelism

Browser fallback MAY serialize independent evaluations sharing one binding but SHALL NOT serialize unrelated worker computations.

#### Scenario: Unrelated work progresses
- **WHEN** a fallback render signals entry and remains suspended on a test gate while unrelated metadata and analysis requests run on their separate workers and independent computation branches start within the render
- **THEN** both requests finish and both branches can signal entry before the gate is released, without contributing findings to the render
- **AND** after release a fresh independent evaluation completes with only its own new message

### Requirement: Automatic check feedback

Public checks SHALL report findings automatically once per finding per call, preserving their return values. Solved constraints, clear travel, intentional contacts and clean checks SHALL remain quiet.

#### Scenario: Conflict
- **WHEN** a solve conflicts after a valid solve
- **THEN** an error names conflicting constraints and reports retention of the last valid solution
- **AND** the caller can still read the committed values

#### Scenario: Free dimensions
- **WHEN** a solve is underconstrained
- **THEN** a warning gives the remaining degrees of freedom

#### Scenario: Interference
- **WHEN** an assembly path reports collision
- **THEN** an error identifies the obstacle, pose and signed gap in mm at the reported minimum

#### Scenario: Incomplete sampling
- **WHEN** travel status is unresolved
- **THEN** a warning reports unresolved intervals and uncertainty without claiming clearance

#### Scenario: Validation and manufacturing
- **WHEN** explicit mesh validation reports invalid geometry and manufacturing reports a recommendation violation
- **THEN** the invalidity produces an error and the recommendation a warning with the reported reasons

### Requirement: Local reporting controls

Automatic producers SHALL accept per-call `diagnostics` modes `auto` (default), `warn` (cap severity at warning) and `silent` (omit automatic findings). Standalone library calls SHALL retain existing report and exception behavior without unsolicited output.

#### Scenario: Expected failures
- **WHEN** the same conflict is probed with silent, warn and default modes
- **THEN** the evaluation collects only a warning followed by an error and all three calls return conflict reports

#### Scenario: Invalid arguments
- **WHEN** a silent assembly check receives malformed input that would normally throw
- **THEN** the exception still propagates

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
