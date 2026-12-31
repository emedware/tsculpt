# computed-facade Specification

## Purpose

Let callers chain geometry operations while keeping base classes usable with ordinary resolved inputs.

## Requirements

### Requirement: Deferred construction and calls

`computedClass(Base)` SHALL defer construction and expose marked base methods. Constructors, methods and functions wrapped by `lift` SHALL resolve direct plain, promised and computed arguments in order before invocation.

#### Scenario: Fluent evaluation

- **WHEN** a computed counter starting at 2 chains marked multiply by 3 and add 1 operations
- **THEN** computing the chain yields a base counter with value 7

#### Scenario: Method visibility

- **WHEN** a known counter facade marks add but leaves hidden unmarked
- **THEN** the facade exposes add and hides hidden

#### Scenario: Lifted input

- **WHEN** a lifted difference function receives a promise for 8 and a computation for 3
- **THEN** computing the result yields 5 and invalidating the second input invalidates the difference

### Requirement: Result wrapping

The facade SHALL support same-class chaining, resolve registered result types through their prototype chain and keep plain results computable.

#### Scenario: Cross-class result

- **WHEN** a lifted function asynchronously returns a subclass of a registered counter base
- **THEN** the caller can chain the registered counter methods before awaiting the result

#### Scenario: Scalar result

- **WHEN** a marked value method returns a number
- **THEN** computing its wrapper resolves to that number

#### Scenario: Deferred method check

- **WHEN** a lifted object resolves to a registered class and a queued call targets an unexposed method
- **THEN** computing the queued call rejects without invoking the method

### Requirement: Composable printable geometry

The public facade SHALL accept concrete and deferred geometry throughout the brick and plate construction and resolve the returned expression at the viewer or CLI evaluation boundary.

#### Scenario: A patterned hollow part

- **WHEN** a sculpt patterns the studs and underside tubes, combines them with the body and subtracts the cavity and bores
- **THEN** the complete expression SHALL type-check and evaluate without author-side compute calls, casts or execution caches
- **AND** viewer and CLI SHALL produce matching dimensions and closed parts for both supported heights
