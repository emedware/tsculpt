## ADDED Requirements

### Requirement: Reusable mating features

A designer SHALL be able to declare a nominal round member and desired fit once and derive directly composable socket members and bore cutters at independent depths and local frames. Each evaluation SHALL resolve that relationship using the applicable public fit precedence, compensation rules and diagnostics.

#### Scenario: One rod fits a socket and a hook

- **WHEN** a rack author derives a foot socket and a hook cutter from the same rod and sliding fit, then changes rod diameter or switches between matching PLA and PETG calibration fixtures
- **THEN** both features SHALL reflect the same resolved female cross section, preserve their requested depths and placements, and expose the existing allowance source and measurement
- **AND** ordinary construction SHALL require neither reading a report to size geometry nor materializing intermediate meshes.

#### Scenario: Functional intent within one printing context

- **WHEN** two relationships specify different fits under the same printing selection
- **THEN** each SHALL resolve its own fit and identify a missing matching calibration through the existing diagnostic behavior.
