# assembly-checks Specification

## Purpose

Support assembly checks consistently across parameterized sculpt models and repeated evaluations.

## Requirements

### Requirement: Assembly checks

The public API SHALL measure minimum gap and locate interference along insertion, sliding or rotation paths. Check tolerance extremes, distinguish intentional interference from collisions and report sampling resolution.

#### Scenario: Assembly checks in use

- **WHEN** a sliding pin clears at both endpoints but intersects a rib halfway
- **THEN** the report identifies the intermediate pose, rib and minimum measured gap

#### Scenario: Additional behavior for assembly checks

- **WHEN** a press-fit region and an unrelated obstruction both overlap at a tolerance extreme
- **THEN** the report separates intentional interference from the obstruction

### Requirement: Invalid or unresolved inputs

When the sampling budget runs out near contact, the operation SHALL mark that interval unresolved rather than declaring the path clear.

#### Scenario: Invalid or unresolved inputs in use

- **WHEN** the sampling budget runs out near contact
- **THEN** the operation must mark that interval unresolved rather than declaring the path clear.
