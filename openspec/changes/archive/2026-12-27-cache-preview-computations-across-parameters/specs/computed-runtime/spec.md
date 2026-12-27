# Spec Delta

## MODIFIED Requirements

### Requirement: Parameter-driven invalidation

When generation parameters change, the renderer SHALL update affected computations before resolving the preview. It SHALL reuse eligible resolved computations whose inputs and observed generation settings are unchanged. Function exports SHALL continue receiving the current parameters, and computations without safe reuse information SHALL be evaluated afresh as needed.

#### Scenario: Constant export observes changed grain

- **WHEN** a sculpt module exports a module-level computed mesh derived from `circle` and the render `grain` changes
- **THEN** the re-rendered mesh reflects the new grain

#### Scenario: Function export observes parameters

- **WHEN** a sculpt module exports a function taking a parameter and the parameter value changes
- **THEN** re-rendering calls the function with the new value and reflects it

#### Scenario: Edit an unrelated parameter

- **WHEN** a parameter edit affects only one branch of a preview with two eligible branches
- **THEN** the unchanged branch is reused and the resulting geometry matches a fresh evaluation
