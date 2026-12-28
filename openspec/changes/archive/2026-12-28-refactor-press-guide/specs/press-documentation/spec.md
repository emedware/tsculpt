# Press documentation delta

## ADDED Requirements

### Requirement: Guide navigation follows reader tasks

The Guide SHALL begin with an end-to-end quickstart and group how-tos by modeling task. Internals SHALL be the final Guide section. The navigation SHALL use reader-facing labels and SHALL be independent of the order and names of OpenSpec capabilities.

#### Scenario: Reader opens the Guide

- **WHEN** a reader opens the Guide in either locale
- **THEN** they can find sections for profiles and faces, solids, placement and repetition, mesh inspection and editing, and tuning and export
- **AND** they can follow a complete quickstart from a sculpt file through preview and export
- **AND** backend selection, fallback and runtime architecture are grouped under the final Internals section

### Requirement: Guide pages explain how to use implemented behavior

A how-to SHALL describe a concrete task, the relevant inputs and choices, the expected result, and any limitations that affect the outcome. The Guide SHALL present this material as instructions and explanations. Its linked specs SHALL retain normative requirements and acceptance scenarios.

#### Scenario: Reader looks up mesh projection

- **WHEN** a reader opens the how-to that covers projection
- **THEN** the page shows how to specify the plane, explains the resulting contour and gives a use for the footprint

### Requirement: Nontrivial public functionality has an on-page example

Every documented public operation beyond basic primitive construction SHALL have an example on the page that teaches it. The example SHALL show the relevant code or commands, how to run it and what to observe. An example SHALL exercise each operation it claims to illustrate. Worked examples and interactive demos SHALL both qualify.

#### Scenario: Reader learns solid lofting

- **WHEN** a reader opens the page teaching `loftSolid`
- **THEN** it shows a runnable square-to-circle loft, such as `squareToCircle`, and explains how section placement and correspondence shape the result

#### Scenario: One example teaches related operations

- **WHEN** a how-to combines projection and thickening in one example
- **THEN** it identifies both steps and explains what each produces

### Requirement: Reorganized documentation routes remain reachable

A renamed, merged or retired documentation route SHALL redirect to its relevant replacement in the same locale. The documentation checks SHALL reject missing redirect targets and redirect cycles.

#### Scenario: Reader follows a link to a merged page

- **WHEN** a reader follows an old English or Simplified Chinese page URL
- **THEN** they reach the relevant section of the replacement page in the same language

## MODIFIED Requirements

### Requirement: Documentation describes implemented behaviour only

A mapped documentation page SHALL link to each OpenSpec capability it covers. Each documented operation, parameter and limit SHALL be recorded in at least one capability mapped to that page. Planned or unimplemented work SHALL remain in `openspec/` and SHALL NOT be published as documentation.

#### Scenario: Page content traces to a spec

- **WHEN** a mapped page documents an operation, parameter or limit
- **THEN** that behaviour is recorded in a mapped OpenSpec capability and the page links to it

#### Scenario: A workflow combines capabilities

- **WHEN** a how-to documents projection and thickening
- **THEN** it maps to and links to both capability specs
