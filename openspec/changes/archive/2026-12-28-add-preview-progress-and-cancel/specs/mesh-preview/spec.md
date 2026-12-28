# Spec Delta

## ADDED Requirements

### Requirement: Elapsed pending-preview progress

While a render or analysis remains pending past the 100 ms delayed indicator, the viewer SHALL show elapsed time in seconds, updating while work is in flight, and SHALL clear it when the latest geometry and statistics settle, on failure or on navigation.

#### Scenario: Long render shows elapsed time

- **WHEN** a render remains pending past 100 ms for 2.4 seconds
- **THEN** the viewer shows continuously increasing elapsed seconds alongside the pending indicator
- **AND** the elapsed display clears when geometry arrives and statistics settle

#### Scenario: Short render keeps the current behavior

- **WHEN** geometry and statistics both arrive after 60 ms
- **THEN** no elapsed progress is shown

#### Scenario: Analysis-only stall shows elapsed progress and cancel

- **WHEN** geometry arrives quickly but analysis remains pending past 100 ms
- **THEN** the viewer shows elapsed seconds and a cancel action for the pending analysis
- **AND** cancelling keeps the displayed geometry, discards the pending statistics and clears the pending state

### Requirement: Cancel pending preview with worker restart

While a preview is pending, the viewer SHALL offer a cancel action that discards the running job and any queued pending edit by replacing the render worker, keeps the previous displayed mesh visible and shows a cancelled status; the next edit SHALL render normally on the new worker.

#### Scenario: Cancel a long render

- **WHEN** the user cancels a render that has been pending for seconds
- **THEN** the in-flight request is rejected by discarding its worker, the previous mesh stays displayed, and a cancelled state is shown
- **AND** a subsequent parameter edit renders on the fresh worker and its latest geometry and statistics display

#### Scenario: Cancel does not let a stale result win

- **WHEN** a cancelled worker's result arrives after cancellation or after a new edit was submitted
- **THEN** the stale result is ignored and cannot replace the displayed mesh or statistics

#### Scenario: Export after cancel uses the preserved mesh

- **WHEN** the user cancels a pending render and then opens Export or Repair
- **THEN** the preserved previous mesh and its statistics are used, and no cancelled-job error surfaces

### Requirement: Finite worker request timeout

Worker requests SHALL time out after a finite configurable default (120 seconds unless overridden), reject with an error naming the request type and timeout, and replace a timed-out worker so subsequent previews can proceed.

#### Scenario: Stuck request times out and recovers

- **WHEN** a worker request receives no response within the configured timeout
- **THEN** its promise rejects with a descriptive timeout error and the viewer leaves the pending state with an error status
- **AND** the worker is replaced and the next render succeeds

#### Scenario: Configured timeout

- **WHEN** the host configures a different timeout for worker requests
- **THEN** requests use that value for both timeout scheduling and the error message
