# configuration-loading Specification

## Purpose

Provide predictable configuration loading behavior across the supported
geometry workflows and their consumers.

## Requirements

### Requirement: Reliable configuration loading
The system SHALL satisfy the following observable behavior for supported inputs.

#### Scenario: Regression behavior
- **WHEN** users select a nondefault config filename with custom defaults
- **THEN** the selected file supplies settings and a later different config does not reuse cached values
