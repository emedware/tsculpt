# geometry-benchmarks Specification

## Purpose

The benchmark command can report environment, backend, timing samples and geometry counts for fixed workloads.

## Requirements

### Requirement: Repeatable geometry benchmark reports

The benchmark command SHALL report environment, backend, timing samples and geometry counts for fixed workloads.

#### Scenario: Run the standard workloads

- **WHEN** a developer runs the benchmark command
- **THEN** the report identifies the coat-rack parameter sequence and four-cylinder cut and separates cold and warmed samples
