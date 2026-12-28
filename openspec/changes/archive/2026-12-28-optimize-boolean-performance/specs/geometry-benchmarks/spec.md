# Spec Delta

## ADDED Requirements

### Requirement: Reproducible boolean-heavy workload

The benchmark command SHALL report the standard 48-segment brick from `example/lego.sculpt.ts` alongside existing workloads. The fixture SHALL preserve the example's dimensions, operand order, overlaps and public call boundaries.

#### Scenario: Reproduce the standard brick

- **WHEN** a developer runs `npm run benchmark`
- **THEN** the report includes a 31.8 × 15.8 × 9.6 mm body, eight radius 2.4 studs on 8 mm pitch with 0.5 mm overlap and 1.8 mm exposed height, 1.2 mm walls and 1 mm roof
- **AND** the workload uses one stud union, cavity subtraction and one final union with three 6 mm exposed rings at X = −8, 0, 8 and Y = 0, each built by subtracting cylinders of radii 3.255 and 2.13 mm with the example's overshoots
- **AND** separate diagnostics cover both single-stud overlaps and eight sequential calls without substituting the older printability fixture for the example

#### Scenario: Compare equivalent geometry

- **WHEN** baseline and optimized builds run on identical inputs
- **THEN** report raw, peak intermediate, cleaned and STL triangle counts separately, with bounds, signed volume, area, topology defects, printability and repeat-run checks
- **AND** compare against independent polygonal reference geometry and the committed baseline, documenting tolerances and any invalid baseline output

### Requirement: Attribute performance and verify budgets

The benchmark suite SHALL separate computation from transfer and validation costs and document reproducible cold and warm measurements. Timings SHALL identify the revision, build mode, machine, runtime, warmup procedure, sample count and summary statistic.

#### Scenario: Profile the reduction

- **WHEN** profiling the baseline and selected Rust strategy
- **THEN** record per-step counts and timings for stud reduction, cavity, ring construction and final union
- **AND** distinguish packing and transfer, BSP, topology, cleanup, simplification, validation and result conversion, including compute calls, bytes transferred and peak memory where measurable
- **AND** compare sequential, grouped, balanced and intermediate simplification strategies with geometry checks

#### Scenario: Verify reference-machine performance

- **WHEN** measuring the standard brick end to end on the documented reference machine
- **THEN** verify a cold CLI compile of at most 2 s and preview including analysis of at most 5 s using the median of at least three independent runs per path
- **AND** report separate warm results and record whether the aspirational 3,500-triangle milestone and approximately 3,000-triangle goal were reached
- **AND** enforce the 5,000-triangle ceiling and correctness checks independently of machine speed
