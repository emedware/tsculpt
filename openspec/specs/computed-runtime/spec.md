# computed-runtime Specification

## Purpose

Allow expensive geometry evaluations to share work and recompute only when their inputs change or a caller invalidates them. Cached node results are concrete resolved geometry (vertices and faces) produced by tessellation-first operations.

## Requirements

### Requirement: Lazy, shared evaluation

A computation SHALL defer its synchronous or asynchronous work until `compute()` and reuse the same promise while pending or successful until invalidated.

#### Scenario: Concurrent consumers

- **WHEN** two callers compute a new node before it settles
- **THEN** both receive the same promise and the computer runs once

#### Scenario: Reuse after success

- **WHEN** a caller computes a previously resolved node without invalidating it
- **THEN** the caller receives the original fulfilled promise

### Requirement: Dependency invalidation

Invalidating a node SHALL clear its cache and notify subscribed dependents transitively without starting new work.

#### Scenario: Shared input

- **WHEN** two derived nodes depend on a source that is invalidated
- **THEN** both become stale and computing one refreshes the source and that branch only

#### Scenario: Invalidation during evaluation

- **WHEN** an earlier run settles after invalidation and a successful second run
- **THEN** the earlier caller receives its own outcome and subsequent calls reuse the second promise

### Requirement: Failure and retry

The runtime SHALL propagate thrown errors and promise rejections and allow retry without explicit invalidation.

#### Scenario: Transient failure

- **WHEN** a computer rejects on its first call and succeeds on its second
- **THEN** the first compute rejects with the original error and the next compute resolves successfully

### Requirement: Dependency-tree invalidation

`invalidateComputations(root)` SHALL invalidate the root and every computation reachable through its dependencies, so a cached computation that read an implicit external input such as `generation` globals recomputes from the new input. Dependents SHALL still be notified through normal invalidation.

#### Scenario: Implicit external input

- **WHEN** a cached computation reads `generation.grain`, the globals change, and its dependency tree is invalidated
- **THEN** the next compute returns the new grain instead of the cached value

#### Scenario: Shared dependency

- **WHEN** a derived computation is invalidated together with its dependencies
- **THEN** both the dependency and the derived computation run again on the next compute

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

### Requirement: Geometry results are cached as resolved vertices

Geometry computation nodes SHALL cache the concrete vertex or mesh result they resolve to, so an unchanged node is reused without repeating tessellation or boolean work. Invalidating a node SHALL clear its cached geometry.

#### Scenario: Reused geometry node

- **WHEN** a geometry node with a resolved contour or mesh is computed again without invalidation
- **THEN** the caller receives the cached resolved geometry without rerunning its constructor or operation

#### Scenario: Invalidated geometry recomputes

- **WHEN** a geometry node is invalidated
- **THEN** its cached geometry is cleared and the next compute produces a new result

#### Scenario: Unchanged shared input

- **WHEN** a derived geometry node is invalidated directly while its upstream operand node is not
- **THEN** recomputing the derived node reuses the upstream node's cached resolved geometry
