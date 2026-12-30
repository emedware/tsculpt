# Spec Delta

## Purpose

Give sculpt authors consistent feedback from built-in checks and custom assertions across interactive previews and command-line compilation.

## ADDED Requirements

### Requirement: Evaluation diagnostics

Each managed sculpt evaluation SHALL collect findings in emission order with severity, code, source and message. Global `assert(condition, message)` and `warn(condition, message)` SHALL record an error and warning respectively on false and remain quiet on true. `info(message)` SHALL always record information.

#### Scenario: Multiple findings
- **WHEN** a model asserts false, awaits a computation, warns on false and calls info
- **THEN** all three messages appear in order and the model can return geometry

#### Scenario: Concurrent evaluations
- **WHEN** two asynchronous models overlap
- **THEN** each receives only its own findings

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

Compilation SHALL print all findings with severity and source to stderr and fail with exit status 1 before writing geometry if any error is present.

#### Scenario: Failed build
- **WHEN** a model returns geometry with two errors
- **THEN** both appear on stderr, the command exits 1 and any existing output remains unchanged

#### Scenario: Advisory findings
- **WHEN** an otherwise successful model has only warnings and information
- **THEN** compilation writes geometry and exits 0

### Requirement: Interactive status

The viewer and Press demos SHALL display current diagnostic counts, highest severity and accessible expandable messages while keeping available geometry visible. They SHALL clear previous findings on reevaluation and ignore superseded results.

#### Scenario: Recoverable error
- **WHEN** a model returns a mesh with an error and a warning
- **THEN** the preview remains visible and both messages are available from the error status

#### Scenario: Corrected model
- **WHEN** a clean evaluation replaces an earlier run and a cancelled run finishes late
- **THEN** neither earlier run contributes messages to the current status
