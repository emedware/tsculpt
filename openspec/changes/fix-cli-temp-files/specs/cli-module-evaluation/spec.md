# Spec Delta

## Purpose

Provide predictable cli module evaluation behavior across the supported geometry workflows and their consumers.

## ADDED Requirements

### Requirement: Reliable cli module evaluation
The system SHALL satisfy the following observable behavior for supported inputs.

#### Scenario: Regression behavior
- **WHEN** users compile the same source concurrently and again after editing it
- **THEN** each compilation evaluates its own current source and cleans only its own temporary file
