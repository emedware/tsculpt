# Press documentation delta

## MODIFIED Requirements

### Requirement: Documentation describes implemented behaviour only

Each documented operation, parameter and limit SHALL be recorded in at least one capability mapped to that page. The committed capability map SHALL provide traceability. Visible spec links SHALL be optional and included only when they help the reader. Planned or unimplemented work SHALL remain in `openspec/` and SHALL NOT be published as documentation.

#### Scenario: Page content traces to a spec

- **WHEN** a mapped page documents an operation, parameter or limit
- **THEN** that behavior is recorded in a mapped capability and can be traced through the capability map without a visible link

#### Scenario: A workflow combines capabilities

- **WHEN** a how-to documents projection and thickening
- **THEN** the capability map associates the page with both specs

### Requirement: Guide pages explain how to use implemented behavior

A how-to SHALL describe a concrete task, the relevant inputs and choices, the expected result, and any limitations that affect the outcome. Both locales SHALL use explanatory prose, instructions and troubleshooting guidance. Normative requirement blocks, copied acceptance scenarios and repeated spec-source boilerplate SHALL stay out of reader-facing prose.

#### Scenario: Reader looks up mesh projection

- **WHEN** a reader opens the how-to that covers projection
- **THEN** the page shows how to specify the plane, explains the resulting contour and gives a use for the footprint

#### Scenario: A copied scenario contains a useful edge case

- **WHEN** a published page describes an edge case inherited from an acceptance scenario
- **THEN** it explains the condition, its practical effect and the reader's options in natural prose
