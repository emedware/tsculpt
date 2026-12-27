# geometry-benchmarks Specification

## Purpose

The benchmark command can report environment, backend, timing samples and geometry counts for fixed workloads.

## Requirements

### Requirement: Repeatable geometry benchmark reports

The benchmark command SHALL report environment, backend, timing samples and geometry counts for fixed workloads.

#### Scenario: Run the standard workloads

- **WHEN** a developer runs the benchmark command
- **THEN** the report identifies the coat-rack parameter sequence and four-cylinder cut and separates cold and warmed samples

### Requirement: Comparable hub construction workloads
The benchmark SHALL report the printable example and original ts-csg box cut separately for the same fixed input sequence, with actual construction method, counts and cold and warm timings.

#### Scenario: Compare two constructions
- **WHEN** the standard benchmark runs
- **THEN** the direct hub uses no subtraction and the reference runs general ts-csg
- **AND** both produce closed, consistently wound hubs with matching sole height, blind sockets and equivalent volume within documented tolerance
