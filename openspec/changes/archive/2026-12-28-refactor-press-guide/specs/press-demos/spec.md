# Press demos delta

## MODIFIED Requirements

### Requirement: Demos cover documented operations

Each demo SHALL illustrate behavior recorded by the capabilities mapped to the page that displays it, and parameter controls SHALL use the ranges declared by the demo's own metadata. The documentation check SHALL reject demos that have no matching capability registered for that page.

#### Scenario: Demo subject inside its capability

- **WHEN** a page mapped to a capability displays a demo
- **THEN** the behavior the demo exercises is described by that capability

#### Scenario: Demo on a page with several capabilities

- **WHEN** a page maps to several capabilities and displays a demo registered under one of them
- **THEN** the documentation check accepts that association regardless of capability ordering

#### Scenario: Demo registered only for unrelated pages

- **WHEN** a page displays a demo that is registered only under capabilities that do not map to the page
- **THEN** the documentation check fails and names the page and demo
