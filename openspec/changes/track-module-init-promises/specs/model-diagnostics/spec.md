## ADDED Requirements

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
- **THEN** initialization findings and notes settle before parameter invalidation and export evaluation, and each finding or note appears once in that render
