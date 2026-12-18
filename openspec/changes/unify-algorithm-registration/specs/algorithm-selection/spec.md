# Spec Delta

## Purpose

Provide predictable algorithm selection behavior across the supported geometry workflows and their consumers.

## ADDED Requirements

### Requirement: Reliable algorithm selection
The system SHALL satisfy the following observable behavior for supported inputs.

#### Scenario: Regression behavior
- **WHEN** users browser, worker, and CLI initialize geometry services
- **THEN** each uses the same documented backend preference for equivalent capabilities
