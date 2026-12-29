# surface-patches Specification

## Purpose

Support generic surface patches consistently across parameterized sculpt models and repeated evaluations.

## Requirements

### Requirement: Generic surface patches
The public API SHALL build ruled surfaces, boundary patches and smooth transitions between arbitrary contours, with optional tangent continuity to adjacent surfaces and shared edge samples.

#### Scenario: Generic surface patches in use
- **WHEN** four noncoplanar curves bound a transition with one smooth neighbor
- **THEN** all four boundaries match and sampled tangent error is within the requested angle

#### Scenario: Additional behavior for surface patches
- **WHEN** two opposing curves have unequal sample counts
- **THEN** the ruled patch preserves both boundaries without cracks

### Requirement: Invalid or unresolved inputs
When two curves disagree at a common corner beyond tolerance, the operation SHALL report the corner and gap without stretching either boundary.

#### Scenario: Invalid or unresolved inputs in use
- **WHEN** two curves disagree at a common corner beyond tolerance
- **THEN** the operation must report the corner and gap without stretching either boundary.
