# Spec Delta

## ADDED Requirements

### Requirement: Boolean-heavy benchmark workload

The benchmark command SHALL include a boolean-heavy multi-feature workload built from the 4×2 brick (box, stud unions, cavity subtraction and ring unions at 48 segments) and report its triangle count, closed-topology result and cold and warm timings alongside the existing workloads.

#### Scenario: Run the boolean-heavy workload

- **WHEN** a developer runs the benchmark command
- **THEN** the report includes the brick workload with result triangle count, watertight/manifold status and cold and warm timings
- **AND** the workload's geometry-equivalence check confirms its bounds and volume match the reference construction
