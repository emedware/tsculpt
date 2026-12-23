# computed-runtime Specification

## Purpose

Allow expensive geometry evaluations to share work and recompute only when their inputs change or a caller invalidates them.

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
